use serde::Serialize;

use crate::pdf::pades::{parse_x509_cert, DigestSigner, KeyAlgorithm};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CertificateSummary {
    pub id: String,
    pub subject: String,
    pub issuer: String,
    pub not_after: Option<String>,
    pub source: String,
}

pub struct SigningIdentity {
    pub cert_der: Vec<u8>,
    pub chain_der: Vec<Vec<u8>>,
    pub algo: KeyAlgorithm,
    signer: Box<DigestSigner<'static>>,
}

impl SigningIdentity {
    pub fn sign(&self, sha256_digest: &[u8]) -> Result<Vec<u8>, String> {
        (self.signer)(sha256_digest)
    }
}

pub fn list_os_certificates() -> Vec<CertificateSummary> {
    #[cfg(windows)]
    {
        windows_store::list_certificates()
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

pub fn load_os_identity(thumbprint: &str) -> Result<SigningIdentity, String> {
    #[cfg(windows)]
    {
        windows_store::load_identity_by_thumbprint(thumbprint)
    }
    #[cfg(not(windows))]
    {
        let _ = thumbprint;
        Err("System certificate store signing is supported on Windows; use a .p12 or .pfx certificate file on this OS."
            .into())
    }
}

pub fn load_p12_identity(p12_bytes: &[u8], passphrase: Option<&str>) -> Result<SigningIdentity, String> {
    #[cfg(windows)]
    {
        windows_store::load_identity_from_p12(p12_bytes, passphrase)
    }
    #[cfg(not(windows))]
    {
        unix_p12::load_identity_from_p12(p12_bytes, passphrase)
    }
}

#[cfg(windows)]
mod windows_store {
    use super::*;
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};
    use winapi::um::libloaderapi::{GetProcAddress, LoadLibraryW};

    const CERT_KEY_PROV_INFO_PROP_ID: u32 = 2;
    const CERT_KEY_CONTEXT_PROP_ID: u32 = 5;
    const CERT_NCRYPT_KEY_HANDLE_PROP_ID: u32 = 78;
    const CRYPT_ACQUIRE_CACHE_FLAG: u32 = 0x0000_0001;
    const CRYPT_ACQUIRE_ALLOW_NCRYPT_KEY_FLAG: u32 = 0x0001_0000;
    const CERT_NCRYPT_KEY_SPEC: u32 = 0xFFFF_FFFF;
    const BCRYPT_PAD_PKCS1: u32 = 0x0000_0002;
    const PKCS12_PREFER_CNG_KSP: u32 = 0x0000_0100;
    const PKCS12_NO_PERSIST_KEY: u32 = 0x0000_8000;
    const CALG_SHA_256: u32 = 0x0000_800C;
    const HP_HASHVAL: u32 = 0x0002;

    #[repr(C)]
    struct CertContext {
        encoding: u32,
        encoded: *const u8,
        encoded_len: u32,
        cert_info: *const c_void,
        store: *mut c_void,
    }

    #[repr(C)]
    struct CryptDataBlob {
        cb_data: u32,
        pb_data: *mut u8,
    }

    #[repr(C)]
    struct BcryptPkcs1PaddingInfo {
        alg_id: *const u16,
    }

    type FnCertOpenSystemStoreW = unsafe extern "system" fn(usize, *const u16) -> *mut c_void;
    type FnCertEnumCertificatesInStore =
        unsafe extern "system" fn(*mut c_void, *const CertContext) -> *const CertContext;
    type FnCertGetCertificateContextProperty =
        unsafe extern "system" fn(*const CertContext, u32, *mut c_void, *mut u32) -> i32;
    type FnCertCloseStore = unsafe extern "system" fn(*mut c_void, u32) -> i32;
    type FnCertFreeCertificateContext = unsafe extern "system" fn(*const CertContext) -> i32;
    type FnCertDuplicateCertificateContext = unsafe extern "system" fn(*const CertContext) -> *const CertContext;
    type FnPfxImportCertStore = unsafe extern "system" fn(*mut CryptDataBlob, *const u16, u32) -> *mut c_void;
    type FnCryptAcquireCertificatePrivateKey =
        unsafe extern "system" fn(*const CertContext, u32, *mut c_void, *mut usize, *mut u32, *mut i32) -> i32;

    type FnNCryptSignHash =
        unsafe extern "system" fn(usize, *const c_void, *const u8, u32, *mut u8, u32, *mut u32, u32) -> i32;
    type FnNCryptFreeObject = unsafe extern "system" fn(usize) -> i32;

    type FnCryptCreateHash = unsafe extern "system" fn(usize, u32, usize, u32, *mut usize) -> i32;
    type FnCryptSetHashParam = unsafe extern "system" fn(usize, u32, *const u8, u32) -> i32;
    type FnCryptSignHashW = unsafe extern "system" fn(usize, u32, *const u16, u32, *mut u8, *mut u32) -> i32;
    type FnCryptDestroyHash = unsafe extern "system" fn(usize) -> i32;
    type FnCryptReleaseContext = unsafe extern "system" fn(usize, u32) -> i32;

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    struct Dll(winapi::shared::minwindef::HMODULE);

    impl Dll {
        fn load(name: &str) -> Option<Self> {
            let w = wide(name);
            let h = unsafe { LoadLibraryW(w.as_ptr()) };
            if h.is_null() {
                None
            } else {
                Some(Self(h))
            }
        }

        unsafe fn sym<T>(&self, name: &str) -> Option<T> {
            let c = std::ffi::CString::new(name).ok()?;
            let p = GetProcAddress(self.0, c.as_ptr());
            if p.is_null() {
                None
            } else {
                Some(std::mem::transmute_copy(&p))
            }
        }
    }

    fn has_private_key(ctx: *const CertContext, get_prop: FnCertGetCertificateContextProperty) -> bool {
        [CERT_KEY_PROV_INFO_PROP_ID, CERT_KEY_CONTEXT_PROP_ID, CERT_NCRYPT_KEY_HANDLE_PROP_ID].into_iter().any(|prop| {
            let mut len = 0u32;
            unsafe { get_prop(ctx, prop, null_mut(), &mut len) != 0 && len > 0 }
        })
    }

    pub fn list_certificates() -> Vec<CertificateSummary> {
        let Some(crypt32) = Dll::load("crypt32.dll") else { return Vec::new() };
        unsafe {
            let Some(open_store): Option<FnCertOpenSystemStoreW> = crypt32.sym("CertOpenSystemStoreW") else {
                return Vec::new();
            };
            let Some(enum_certs): Option<FnCertEnumCertificatesInStore> = crypt32.sym("CertEnumCertificatesInStore")
            else {
                return Vec::new();
            };
            let Some(get_prop): Option<FnCertGetCertificateContextProperty> =
                crypt32.sym("CertGetCertificateContextProperty")
            else {
                return Vec::new();
            };
            let Some(close_store): Option<FnCertCloseStore> = crypt32.sym("CertCloseStore") else {
                return Vec::new();
            };

            let store_name = wide("MY");
            let store = open_store(0, store_name.as_ptr());
            if store.is_null() {
                return Vec::new();
            }

            let mut out = Vec::new();
            let mut ctx = enum_certs(store, null());
            while !ctx.is_null() {
                if has_private_key(ctx, get_prop) {
                    let der = std::slice::from_raw_parts((*ctx).encoded, (*ctx).encoded_len as usize);
                    if let Ok(info) = parse_x509_cert(der) {
                        out.push(CertificateSummary {
                            id: info.thumbprint,
                            subject: info.subject_cn,
                            issuer: info.issuer_cn,
                            not_after: info.not_after,
                            source: "os".into(),
                        });
                    }
                }
                ctx = enum_certs(store, ctx);
            }
            close_store(store, 0);
            out
        }
    }

    pub fn load_identity_by_thumbprint(thumbprint: &str) -> Result<SigningIdentity, String> {
        let target = thumbprint.to_ascii_uppercase();
        let crypt32 = Dll::load("crypt32.dll").ok_or("could not load crypt32.dll")?;
        unsafe {
            let open_store: FnCertOpenSystemStoreW =
                crypt32.sym("CertOpenSystemStoreW").ok_or("missing CertOpenSystemStoreW")?;
            let enum_certs: FnCertEnumCertificatesInStore =
                crypt32.sym("CertEnumCertificatesInStore").ok_or("missing CertEnumCertificatesInStore")?;
            let get_prop: FnCertGetCertificateContextProperty =
                crypt32.sym("CertGetCertificateContextProperty").ok_or("missing CertGetCertificateContextProperty")?;
            let dup_ctx: FnCertDuplicateCertificateContext =
                crypt32.sym("CertDuplicateCertificateContext").ok_or("missing CertDuplicateCertificateContext")?;
            let close_store: FnCertCloseStore = crypt32.sym("CertCloseStore").ok_or("missing CertCloseStore")?;

            let store_name = wide("MY");
            let store = open_store(0, store_name.as_ptr());
            if store.is_null() {
                return Err("could not open Windows certificate store".into());
            }

            let mut found: Option<(*const CertContext, Vec<u8>, bool)> = None;
            let mut ctx = enum_certs(store, null());
            while !ctx.is_null() {
                if has_private_key(ctx, get_prop) {
                    let der = std::slice::from_raw_parts((*ctx).encoded, (*ctx).encoded_len as usize).to_vec();
                    if let Ok(info) = parse_x509_cert(&der) {
                        if info.thumbprint.eq_ignore_ascii_case(&target) {
                            found = Some((dup_ctx(ctx), der, info.is_ec));
                            break;
                        }
                    }
                }
                ctx = enum_certs(store, ctx);
            }
            close_store(store, 0);

            let (cert_ptr, cert_der, is_ec) = found.ok_or("selected certificate not found in Windows store")?;
            build_windows_identity(cert_ptr, null_mut(), cert_der, Vec::new(), is_ec)
        }
    }

    pub fn load_identity_from_p12(p12_bytes: &[u8], passphrase: Option<&str>) -> Result<SigningIdentity, String> {
        let crypt32 = Dll::load("crypt32.dll").ok_or("could not load crypt32.dll")?;
        unsafe {
            let pfx_import: FnPfxImportCertStore =
                crypt32.sym("PFXImportCertStore").ok_or("missing PFXImportCertStore")?;
            let enum_certs: FnCertEnumCertificatesInStore =
                crypt32.sym("CertEnumCertificatesInStore").ok_or("missing CertEnumCertificatesInStore")?;
            let get_prop: FnCertGetCertificateContextProperty =
                crypt32.sym("CertGetCertificateContextProperty").ok_or("missing CertGetCertificateContextProperty")?;
            let dup_ctx: FnCertDuplicateCertificateContext =
                crypt32.sym("CertDuplicateCertificateContext").ok_or("missing CertDuplicateCertificateContext")?;
            let close_store: FnCertCloseStore = crypt32.sym("CertCloseStore").ok_or("missing CertCloseStore")?;

            let mut buf = p12_bytes.to_vec();
            let mut blob = CryptDataBlob { cb_data: buf.len() as u32, pb_data: buf.as_mut_ptr() };
            let pw_buf = passphrase.map(wide);
            let pw_ptr = pw_buf.as_ref().map_or(null(), |v| v.as_ptr());
            let store = pfx_import(&mut blob, pw_ptr, PKCS12_PREFER_CNG_KSP | PKCS12_NO_PERSIST_KEY);
            if store.is_null() {
                return Err("could not open certificate file: wrong password or invalid PKCS#12".into());
            }

            let mut leaf: Option<(*const CertContext, Vec<u8>, bool)> = None;
            let mut chain = Vec::new();
            let mut ctx = enum_certs(store, null());
            while !ctx.is_null() {
                let der = std::slice::from_raw_parts((*ctx).encoded, (*ctx).encoded_len as usize).to_vec();
                if leaf.is_none() && has_private_key(ctx, get_prop) {
                    let is_ec = parse_x509_cert(&der).map(|c| c.is_ec).unwrap_or(false);
                    leaf = Some((dup_ctx(ctx), der, is_ec));
                } else {
                    chain.push(der);
                }
                ctx = enum_certs(store, ctx);
            }

            let Some((cert_ptr, cert_der, is_ec)) = leaf else {
                close_store(store, 0);
                return Err("no signing private key found in certificate file".into());
            };
            build_windows_identity(cert_ptr, store, cert_der, chain, is_ec)
        }
    }

    struct OwnedCertContext {
        ctx: *const CertContext,
        store: *mut c_void,
    }

    impl OwnedCertContext {
        fn as_ptr(&self) -> *const CertContext {
            self.ctx
        }
    }

    impl Drop for OwnedCertContext {
        fn drop(&mut self) {
            if let Some(crypt32) = Dll::load("crypt32.dll") {
                unsafe {
                    if let Some(free_ctx) = crypt32.sym::<FnCertFreeCertificateContext>("CertFreeCertificateContext") {
                        if !self.ctx.is_null() {
                            free_ctx(self.ctx);
                        }
                    }
                    if let Some(close_store) = crypt32.sym::<FnCertCloseStore>("CertCloseStore") {
                        if !self.store.is_null() {
                            close_store(self.store, 0);
                        }
                    }
                }
            }
        }
    }

    fn build_windows_identity(
        cert_ptr: *const CertContext,
        store: *mut c_void,
        cert_der: Vec<u8>,
        chain_der: Vec<Vec<u8>>,
        is_ec: bool,
    ) -> Result<SigningIdentity, String> {
        let owned = OwnedCertContext { ctx: cert_ptr, store };
        let algo = if is_ec { KeyAlgorithm::EcdsaSha256 } else { KeyAlgorithm::RsaSha256 };
        let signer = move |digest: &[u8]| -> Result<Vec<u8>, String> {
            let crypt32 = Dll::load("crypt32.dll").ok_or("could not load crypt32.dll")?;
            let acquire: FnCryptAcquireCertificatePrivateKey = unsafe {
                crypt32.sym("CryptAcquireCertificatePrivateKey").ok_or("missing CryptAcquireCertificatePrivateKey")?
            };
            let mut key_handle: usize = 0;
            let mut key_spec: u32 = 0;
            let mut caller_free: i32 = 0;
            let ok = unsafe {
                acquire(
                    owned.as_ptr(),
                    CRYPT_ACQUIRE_CACHE_FLAG | CRYPT_ACQUIRE_ALLOW_NCRYPT_KEY_FLAG,
                    null_mut(),
                    &mut key_handle,
                    &mut key_spec,
                    &mut caller_free,
                )
            };
            if ok == 0 || key_handle == 0 {
                return Err("could not access certificate private key".into());
            }

            if key_spec == CERT_NCRYPT_KEY_SPEC {
                let ncrypt = Dll::load("ncrypt.dll").ok_or("could not load ncrypt.dll")?;
                let sign_hash: FnNCryptSignHash =
                    unsafe { ncrypt.sym("NCryptSignHash").ok_or("missing NCryptSignHash")? };
                let free_obj: FnNCryptFreeObject =
                    unsafe { ncrypt.sym("NCryptFreeObject").ok_or("missing NCryptFreeObject")? };
                let sha256_w = wide("SHA256");
                let pad = BcryptPkcs1PaddingInfo { alg_id: sha256_w.as_ptr() };
                let (pad_ptr, flags) =
                    if is_ec { (null(), 0u32) } else { (&pad as *const _ as *const c_void, BCRYPT_PAD_PKCS1) };
                let mut sig_len = 0u32;
                let st1 = unsafe {
                    sign_hash(
                        key_handle,
                        pad_ptr,
                        digest.as_ptr(),
                        digest.len() as u32,
                        null_mut(),
                        0,
                        &mut sig_len,
                        flags,
                    )
                };
                if st1 != 0 || sig_len == 0 {
                    if caller_free != 0 {
                        unsafe { free_obj(key_handle) };
                    }
                    return Err(format!("NCryptSignHash size query failed (0x{:08X})", st1 as u32));
                }
                let mut sig = vec![0u8; sig_len as usize];
                let st2 = unsafe {
                    sign_hash(
                        key_handle,
                        pad_ptr,
                        digest.as_ptr(),
                        digest.len() as u32,
                        sig.as_mut_ptr(),
                        sig_len,
                        &mut sig_len,
                        flags,
                    )
                };
                if caller_free != 0 {
                    unsafe { free_obj(key_handle) };
                }
                if st2 != 0 {
                    return Err(format!("NCryptSignHash failed (0x{:08X})", st2 as u32));
                }
                sig.truncate(sig_len as usize);
                if is_ec {
                    return encode_ecdsa_der_sig(&sig);
                }
                Ok(sig)
            } else {
                let advapi = Dll::load("advapi32.dll").ok_or("could not load advapi32.dll")?;
                let create_hash: FnCryptCreateHash =
                    unsafe { advapi.sym("CryptCreateHash").ok_or("missing CryptCreateHash")? };
                let set_param: FnCryptSetHashParam =
                    unsafe { advapi.sym("CryptSetHashParam").ok_or("missing CryptSetHashParam")? };
                let sign_hash: FnCryptSignHashW =
                    unsafe { advapi.sym("CryptSignHashW").ok_or("missing CryptSignHashW")? };
                let destroy_hash: FnCryptDestroyHash =
                    unsafe { advapi.sym("CryptDestroyHash").ok_or("missing CryptDestroyHash")? };
                let release_ctx: FnCryptReleaseContext =
                    unsafe { advapi.sym("CryptReleaseContext").ok_or("missing CryptReleaseContext")? };

                let mut h_hash: usize = 0;
                let res = (|| -> Result<Vec<u8>, String> {
                    if unsafe { create_hash(key_handle, CALG_SHA_256, 0, 0, &mut h_hash) } == 0 {
                        return Err("CryptCreateHash failed".into());
                    }
                    if unsafe { set_param(h_hash, HP_HASHVAL, digest.as_ptr(), 0) } == 0 {
                        return Err("CryptSetHashParam failed".into());
                    }
                    let mut len = 0u32;
                    if unsafe { sign_hash(h_hash, key_spec, null(), 0, null_mut(), &mut len) } == 0 || len == 0 {
                        return Err("CryptSignHashW size query failed".into());
                    }
                    let mut sig = vec![0u8; len as usize];
                    if unsafe { sign_hash(h_hash, key_spec, null(), 0, sig.as_mut_ptr(), &mut len) } == 0 {
                        return Err("CryptSignHashW failed".into());
                    }
                    sig.truncate(len as usize);
                    sig.reverse();
                    Ok(sig)
                })();
                if h_hash != 0 {
                    unsafe { destroy_hash(h_hash) };
                }
                if caller_free != 0 {
                    unsafe { release_ctx(key_handle, 0) };
                }
                res
            }
        };

        Ok(SigningIdentity { cert_der, chain_der, algo, signer: Box::new(signer) })
    }

    fn encode_ecdsa_der_sig(raw: &[u8]) -> Result<Vec<u8>, String> {
        if raw.len() < 2 || (raw.len() & 1) != 0 {
            return Err("invalid ECDSA signature length".into());
        }
        let half = raw.len() / 2;
        let int_der = |slice: &[u8]| -> Vec<u8> {
            let start = slice.iter().position(|&b| b != 0).unwrap_or(slice.len().saturating_sub(1));
            let mut v = slice[start..].to_vec();
            if v[0] & 0x80 != 0 {
                v.insert(0, 0);
            }
            crate::pdf::pades::der_tlv(0x02, &v)
        };
        Ok(crate::pdf::pades::der_seq(&[int_der(&raw[..half]), int_der(&raw[half..])]))
    }
}

#[cfg(not(windows))]
mod unix_p12 {
    use super::*;
    use base64::Engine;
    use std::io::Write;
    use std::process::{Command, Stdio};

    pub fn load_identity_from_p12(p12_bytes: &[u8], passphrase: Option<&str>) -> Result<SigningIdentity, String> {
        let cert_pem =
            run_openssl(p12_bytes, passphrase, &["pkcs12", "-clcerts", "-nokeys", "-passin", "env:EZ_P12_PASS"])?;
        let key_pem =
            run_openssl(p12_bytes, passphrase, &["pkcs12", "-nocerts", "-nodes", "-passin", "env:EZ_P12_PASS"])?;
        let cert_der = decode_first_pem(&cert_pem, "CERTIFICATE")?;
        let key_der =
            decode_first_pem(&key_pem, "PRIVATE KEY").or_else(|_| decode_first_pem(&key_pem, "RSA PRIVATE KEY"))?;
        let info = parse_x509_cert(&cert_der)?;
        if info.is_ec {
            return Err("ECDSA .p12 signing on Unix requires RSA certificates in this build".into());
        }
        let signer = move |digest: &[u8]| -> Result<Vec<u8>, String> {
            let arr: [u8; 32] = digest.try_into().map_err(|_| String::from("invalid digest length"))?;
            crate::pdf::pades::rsa_sign_sha256_pkcs1_key(&key_der, &arr)
        };
        Ok(SigningIdentity { cert_der, chain_der: Vec::new(), algo: KeyAlgorithm::RsaSha256, signer: Box::new(signer) })
    }

    fn run_openssl(stdin_bytes: &[u8], passphrase: Option<&str>, args: &[&str]) -> Result<String, String> {
        let mut cmd = Command::new("openssl");
        cmd.args(args).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        if let Some(secret) = passphrase {
            cmd.env("EZ_P12_PASS", secret);
        } else {
            cmd.env("EZ_P12_PASS", std::ffi::OsString::new());
        }
        let mut child = cmd.spawn().map_err(|e| format!("could not launch openssl to read PKCS#12 file: {e}"))?;
        if let Some(mut stdin) = child.stdin.take() {
            let _ = stdin.write_all(stdin_bytes);
        }
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err("could not open certificate file: wrong password or invalid PKCS#12".into());
        }
        String::from_utf8(out.stdout).map_err(|e| e.to_string())
    }

    fn decode_first_pem(pem: &str, label: &str) -> Result<Vec<u8>, String> {
        let begin = format!("-----BEGIN {label}-----");
        let end = format!("-----END {label}-----");
        let start = pem.find(&begin).ok_or_else(|| format!("missing {label} block"))? + begin.len();
        let stop = pem[start..].find(&end).ok_or_else(|| format!("unterminated {label} block"))?;
        let b64: String = pem[start..start + stop].chars().filter(|c| !c.is_whitespace()).collect();
        base64::engine::general_purpose::STANDARD.decode(b64).map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::fixture;
    use sha2::{Digest, Sha256};

    const RSA_SIGNATURE_SHA256: &str = "ad7ed5d19a0f0beb784df7b670c1ec1bceaa9db104b483744d31cd493efc3466";

    fn password() -> String {
        std::fs::read_to_string(fixture("sign-password.txt")).unwrap().trim().to_string()
    }

    fn load(name: &str, password: &str) -> Result<SigningIdentity, String> {
        load_p12_identity(&std::fs::read(fixture(name)).unwrap(), Some(password))
    }

    fn hex(bytes: &[u8]) -> String {
        bytes.iter().map(|b| format!("{b:02x}")).collect()
    }

    #[test]
    fn signs_with_rsa_certificate_files() {
        for name in ["sign-rsa.p12", "sign-rsa-csp.p12"] {
            let identity = load(name, &password()).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!(parse_x509_cert(&identity.cert_der).unwrap().subject_cn, "EzReader test");
            let signature = (identity.signer)(&Sha256::digest(b"EzReader")).unwrap_or_else(|e| panic!("{name}: {e}"));
            assert_eq!(hex(&Sha256::digest(&signature)), RSA_SIGNATURE_SHA256, "{name}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn signs_with_an_ec_certificate_file() {
        let identity = load("sign-ec.p12", &password()).unwrap();
        assert!(matches!(identity.algo, KeyAlgorithm::EcdsaSha256));
        let signature = (identity.signer)(&Sha256::digest(b"EzReader")).unwrap();
        assert_eq!(signature[0], 0x30);
        assert_eq!(signature[1] as usize, signature.len() - 2);
    }

    #[test]
    fn refuses_a_wrong_password() {
        assert!(load("sign-rsa.p12", &password().to_uppercase()).err().unwrap().contains("wrong password"));
    }
}
