use serde::Deserialize;
use tauri::AppHandle;
use tauri_plugin_dialog::{DialogExt, FilePath};

use crate::error::CmdResult;
use crate::fsutil;
use crate::grants::RequestedPath;
use crate::pdf::cert_store::{self, CertificateSummary};
use crate::pdf::pades::{self, PdfSignatureInfo, SigningMeta, VisibleStamp};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignPdfRequest {
    pub thumbprint: Option<String>,
    pub p12_path: Option<RequestedPath>,
    pub password: Option<String>,
    pub reason: Option<String>,
    pub location: Option<String>,
    pub visible: Option<VisibleStamp>,
}

#[tauri::command(async)]
pub fn list_signing_certificates() -> CmdResult<Vec<CertificateSummary>> {
    Ok(cert_store::list_os_certificates())
}

#[tauri::command(async)]
pub fn open_certificate_dialog(app: AppHandle) -> CmdResult<Option<String>> {
    let picked =
        app.dialog().file().add_filter("PKCS#12 Certificate", &["p12", "pfx"]).blocking_pick_file().map(|p| match p {
            FilePath::Path(pb) => pb.to_string_lossy().into_owned(),
            FilePath::Url(u) => u.to_string(),
        });
    if let Some(path) = &picked {
        crate::grants::allow_file(path);
    }
    Ok(picked)
}

#[tauri::command(async)]
pub fn inspect_pdf_signatures(file_path: RequestedPath) -> CmdResult<Vec<PdfSignatureInfo>> {
    let bytes = std::fs::read(file_path.file()?).map_err(|e| format!("could not read PDF: {e}"))?;
    pades::inspect_pdf_signatures(&bytes).map_err(Into::into)
}

#[tauri::command(async)]
pub fn sign_pdf_with_certificate(
    input_path: RequestedPath,
    output_path: RequestedPath,
    request: SignPdfRequest,
) -> CmdResult<PdfSignatureInfo> {
    let (input, output) = (input_path.file()?, output_path.file()?);
    let p12 = request.p12_path.filter(|path| !path.is_empty()).map(|path| path.file()).transpose()?;

    let identity = if let Some(p12) = p12 {
        let p12_bytes = std::fs::read(p12).map_err(|e| format!("could not read certificate file: {e}"))?;
        cert_store::load_p12_identity(&p12_bytes, request.password.as_deref())?
    } else if let Some(thumb) = request.thumbprint.as_deref().filter(|s| !s.is_empty()) {
        cert_store::load_os_identity(thumb)?
    } else {
        return Err("select a certificate or a .p12/.pfx file first".into());
    };

    let original = std::fs::read(&input).map_err(|e| format!("could not read PDF: {e}"))?;
    let (utc_timestamp, pdf_date) = pades::now_timestamps();
    let meta = SigningMeta {
        reason: request.reason,
        location: request.location,
        visible: request.visible,
        utc_timestamp,
        pdf_date,
    };

    let (signed, info) = pades::sign_pdf_incremental(
        &original,
        &identity.cert_der,
        &identity.chain_der,
        identity.algo,
        &meta,
        &|digest| identity.sign(digest),
    )?;

    fsutil::write_atomic(&output, |tmp| std::fs::write(tmp, &signed).map_err(|e| e.to_string()))
        .map_err(|e| format!("could not write signed PDF: {e}"))?;
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_util::{assert_refused, fixture, not_granted, requested, tmp};

    fn with_p12(path: impl AsRef<std::path::Path>, password: Option<String>) -> SignPdfRequest {
        let request = serde_json::json!({ "p12Path": path.as_ref().to_string_lossy(), "password": password });
        serde_json::from_value(request).unwrap()
    }

    #[test]
    fn signing_commands_refuse_ungranted_paths() {
        let secret = || requested(not_granted("secret.pdf"));
        let granted = || requested(tmp("sign-refusal.pdf"));
        let request = || with_p12(tmp("sign-refusal.p12"), None);

        assert_refused("inspect", inspect_pdf_signatures(secret()));
        assert_refused("the input", sign_pdf_with_certificate(secret(), granted(), request()));
        assert_refused("the output", sign_pdf_with_certificate(granted(), secret(), request()));
        let certificate = with_p12(not_granted("id.p12"), None);
        assert_refused("the certificate", sign_pdf_with_certificate(granted(), granted(), certificate));
    }

    #[test]
    fn an_empty_certificate_path_counts_as_no_certificate() {
        let granted = || requested(tmp("sign-nothing.pdf"));
        let refused = sign_pdf_with_certificate(granted(), granted(), with_p12("", None)).unwrap_err();
        assert!(refused.detail.contains("select a certificate"), "{refused}");
    }

    #[test]
    fn a_signed_copy_is_complete_and_leaves_no_other_file() {
        let folder = std::path::PathBuf::from(tmp("sign-output"));
        std::fs::create_dir_all(&folder).unwrap();
        crate::grants::allow_dir(&folder.to_string_lossy());
        let (input, certificate, output) = (folder.join("in.pdf"), folder.join("id.p12"), folder.join("out.pdf"));
        std::fs::write(&input, pades::tests::minimal_pdf_bytes()).unwrap();
        std::fs::copy(fixture("sign-rsa.p12"), &certificate).unwrap();
        std::fs::write(&output, b"an older file").unwrap();
        let password = std::fs::read_to_string(fixture("sign-password.txt")).unwrap().trim().to_string();

        let request = with_p12(&certificate, Some(password));
        sign_pdf_with_certificate(requested(&input), requested(&output), request).unwrap();

        let signatures = inspect_pdf_signatures(requested(&output)).unwrap();
        assert_eq!(signatures.len(), 1);
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 3, "a temporary file was left");
        std::fs::remove_dir_all(folder).unwrap();
    }
}
