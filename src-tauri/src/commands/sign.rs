use serde::Deserialize;
use tauri::AppHandle;
use tauri_plugin_dialog::{DialogExt, FilePath};

use crate::error::CmdResult;
use crate::pdf::cert_store::{self, CertificateSummary};
use crate::pdf::pades::{self, PdfSignatureInfo, SigningMeta, VisibleStamp};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SignPdfRequest {
    pub thumbprint: Option<String>,
    pub p12_path: Option<String>,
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
pub fn inspect_pdf_signatures(file_path: String) -> CmdResult<Vec<PdfSignatureInfo>> {
    crate::grants::check(&file_path)?;
    let bytes = std::fs::read(&file_path).map_err(|e| format!("could not read PDF: {e}"))?;
    pades::inspect_pdf_signatures(&bytes).map_err(Into::into)
}

#[tauri::command(async)]
pub fn sign_pdf_with_certificate(
    input_path: String,
    output_path: String,
    request: SignPdfRequest,
) -> CmdResult<PdfSignatureInfo> {
    crate::grants::check_all([&input_path, &output_path])?;
    if let Some(p12) = request.p12_path.as_deref().filter(|s| !s.is_empty()) {
        crate::grants::check(p12)?;
    }

    let identity = if let Some(p12) = request.p12_path.as_deref().filter(|s| !s.is_empty()) {
        let p12_bytes = std::fs::read(p12).map_err(|e| format!("could not read certificate file: {e}"))?;
        cert_store::load_p12_identity(&p12_bytes, request.password.as_deref().unwrap_or(""))?
    } else if let Some(thumb) = request.thumbprint.as_deref().filter(|s| !s.is_empty()) {
        cert_store::load_os_identity(thumb)?
    } else {
        return Err("select a certificate or a .p12/.pfx file first".into());
    };

    let original = std::fs::read(&input_path).map_err(|e| format!("could not read PDF: {e}"))?;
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

    let tmp_path = format!("{output_path}.tmp-{}", std::process::id());
    std::fs::write(&tmp_path, &signed).map_err(|e| format!("could not write signed PDF: {e}"))?;
    if let Err(e) = std::fs::rename(&tmp_path, &output_path) {
        let _ = std::fs::remove_file(&tmp_path);
        return Err(format!("could not finalize signed PDF: {e}").into());
    }
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ErrorCode;

    #[test]
    fn signing_commands_refuse_ungranted_paths() {
        let dir = std::env::temp_dir().join(format!("ungranted-sign-{}", std::process::id()));
        let secret = dir.join("secret.pdf").to_string_lossy().into_owned();
        let out = dir.join("signed.pdf").to_string_lossy().into_owned();
        let p12 = dir.join("id.p12").to_string_lossy().into_owned();

        assert_eq!(inspect_pdf_signatures(secret.clone()).unwrap_err().code, ErrorCode::NotAllowed);
        assert_eq!(
            sign_pdf_with_certificate(
                secret,
                out,
                SignPdfRequest {
                    thumbprint: Some("ABC".into()),
                    p12_path: None,
                    password: None,
                    reason: None,
                    location: None,
                    visible: None,
                },
            )
            .unwrap_err()
            .code,
            ErrorCode::NotAllowed
        );
        assert_eq!(
            sign_pdf_with_certificate(
                crate::test_util::tmp("granted-sign-in.pdf"),
                crate::test_util::tmp("granted-sign-out.pdf"),
                SignPdfRequest {
                    thumbprint: None,
                    p12_path: Some(p12),
                    password: None,
                    reason: None,
                    location: None,
                    visible: None,
                },
            )
            .unwrap_err()
            .code,
            ErrorCode::NotAllowed
        );
    }
}
