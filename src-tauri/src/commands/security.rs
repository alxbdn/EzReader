use crate::error::{CmdResult, ErrorCode, PdfError};
use std::collections::BTreeMap;
use std::sync::Arc;

use lopdf::encryption::crypt_filters::{Aes256CryptFilter, CryptFilter};
use lopdf::{Document, EncryptionState, EncryptionVersion, Permissions};

use crate::fsutil;
use crate::grants::RequestedPath;

#[tauri::command(async)]
pub fn encrypt_pdf(input_path: RequestedPath, output_path: RequestedPath, password: String) -> CmdResult<()> {
    let (input, output) = (input_path.file()?, output_path.file()?);
    if password.is_empty() {
        return Err(PdfError::new(ErrorCode::EmptyPassword, "The password is empty"));
    }
    let mut doc = Document::load(&input).map_err(|e| e.to_string())?;
    if doc.is_encrypted() {
        return Err(PdfError::new(ErrorCode::AlreadyEncrypted, "This PDF is already encrypted"));
    }
    let mut key = [0u8; 32];
    getrandom::fill(&mut key).map_err(|e| format!("No randomness available: {e}"))?;
    let filter: Arc<dyn CryptFilter> = Arc::new(Aes256CryptFilter);
    let state = EncryptionState::try_from(EncryptionVersion::V5 {
        encrypt_metadata: true,
        crypt_filters: BTreeMap::from([(b"StdCF".to_vec(), filter)]),
        file_encryption_key: &key,
        stream_filter: b"StdCF".to_vec(),
        string_filter: b"StdCF".to_vec(),
        owner_password: &password,
        user_password: &password,
        permissions: Permissions::all(),
    })
    .map_err(|e| e.to_string())?;
    doc.encrypt(&state).map_err(|e| e.to_string())?;
    fsutil::save_document(&mut doc, &output).map_err(PdfError::from)
}

#[tauri::command(async)]
pub fn decrypt_pdf(input_path: RequestedPath, output_path: RequestedPath, password: String) -> CmdResult<()> {
    let (input, output) = (input_path.file()?, output_path.file()?);
    let mut doc = Document::load_with_password(&input, &password).map_err(|e| {
        let text = e.to_string();
        if text.to_lowercase().contains("password") || text.to_lowercase().contains("decrypt") {
            PdfError::new(ErrorCode::WrongPassword, "wrong password")
        } else {
            PdfError::from(text)
        }
    })?;
    if doc.is_encrypted() {
        doc.decrypt(&password).map_err(|_| PdfError::new(ErrorCode::WrongPassword, "wrong password"))?;
    }
    doc.trailer.remove(b"Encrypt");
    fsutil::save_document(&mut doc, &output).map_err(PdfError::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{assert_refused, fixture, not_granted, requested, tmp};

    fn random_password() -> String {
        let mut bytes = [0u8; 12];
        getrandom::fill(&mut bytes).unwrap();
        let mut pw: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        pw.push('\u{e9}');
        pw
    }

    #[test]
    fn encrypt_then_decrypt_round_trip() {
        let locked = tmp("locked.pdf");
        let open = tmp("unlocked.pdf");
        let pw = random_password();
        let src = fixture("objstm-indirect-length.pdf");
        crate::grants::allow_file(&src);
        encrypt_pdf(requested(src), requested(&locked), pw.clone()).unwrap();

        let raw = Document::load(&locked);
        assert!(raw.is_err() || raw.unwrap().is_encrypted(), "the file needs its password");
        let decrypt = |password| decrypt_pdf(requested(&locked), requested(&open), password);
        assert!(decrypt(random_password()).unwrap_err().code == ErrorCode::WrongPassword);

        decrypt(pw).unwrap();
        let doc = Document::load(&open).unwrap();
        assert!(!doc.is_encrypted());
        assert_eq!(doc.get_pages().len(), 2);
        assert!(doc.extract_text(&[1]).unwrap().contains("Page 1"));

        for p in [locked, open] {
            std::fs::remove_file(p).ok();
        }
    }

    #[test]
    fn empty_password_is_refused() {
        let src = fixture("objstm-indirect-length.pdf");
        crate::grants::allow_file(&src);
        let refused = encrypt_pdf(requested(src), requested(tmp("x.pdf")), String::new());
        assert_eq!(refused.unwrap_err().code, ErrorCode::EmptyPassword);
    }

    #[test]
    fn passwords_refuse_each_path_that_was_not_granted() {
        for command in [encrypt_pdf, decrypt_pdf] {
            let (granted, other) = (tmp("password-refusal.pdf"), not_granted("other.pdf"));
            assert_refused("the input", command(requested(&other), requested(&granted), "pw".into()));
            assert_refused("the output", command(requested(&granted), requested(&other), "pw".into()));
        }
    }
}
