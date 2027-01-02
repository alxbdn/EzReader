use std::collections::BTreeMap;

use lopdf::{Document, Object, ObjectId};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

const CONTENTS_HEX_LEN: usize = 16_384;
const BYTERANGE_PLACEHOLDER: &[u8] = b"[0000000000 0000000000 0000000000 0000000000]";

const OID_DATA: &[u32] = &[1, 2, 840, 113549, 1, 7, 1];
const OID_SIGNED_DATA: &[u32] = &[1, 2, 840, 113549, 1, 7, 2];
const OID_CONTENT_TYPE: &[u32] = &[1, 2, 840, 113549, 1, 9, 3];
const OID_MESSAGE_DIGEST: &[u32] = &[1, 2, 840, 113549, 1, 9, 4];
const OID_SIGNING_TIME: &[u32] = &[1, 2, 840, 113549, 1, 9, 5];
const OID_SIGNING_CERT_V2: &[u32] = &[1, 2, 840, 113549, 1, 9, 16, 2, 47];
const OID_SHA256: &[u32] = &[2, 16, 840, 1, 101, 3, 4, 2, 1];
#[cfg(any(not(windows), test))]
const OID_RSA_ENCRYPTION: &[u32] = &[1, 2, 840, 113549, 1, 1, 1];
const OID_SHA256_WITH_RSA: &[u32] = &[1, 2, 840, 113549, 1, 1, 11];
const OID_ECDSA_WITH_SHA256: &[u32] = &[1, 2, 840, 10045, 4, 3, 2];
const OID_COMMON_NAME: &[u32] = &[2, 5, 4, 3];

pub type DigestSigner<'a> = dyn Fn(&[u8]) -> Result<Vec<u8>, String> + 'a;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum KeyAlgorithm {
    RsaSha256,
    #[allow(dead_code)]
    EcdsaSha256,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PdfSignatureInfo {
    pub field_name: String,
    pub signer: String,
    pub issuer: String,
    pub reason: Option<String>,
    pub location: Option<String>,
    pub signing_time: Option<String>,
    pub sub_filter: Option<String>,
    pub thumbprint: Option<String>,
    pub is_pades: bool,
    pub covers_whole_file: bool,
    pub digest_matches: bool,
    pub status: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VisibleStamp {
    pub page: u32,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone)]
pub struct SigningMeta {
    pub reason: Option<String>,
    pub location: Option<String>,
    pub visible: Option<VisibleStamp>,
    pub utc_timestamp: String,
    pub pdf_date: String,
}

#[derive(Debug, Clone)]
pub struct CertInfo {
    pub subject_cn: String,
    pub issuer_cn: String,
    pub issuer_der: Vec<u8>,
    pub serial_der: Vec<u8>,
    #[allow(dead_code)]
    pub not_after: Option<String>,
    pub thumbprint: String,
    pub is_ec: bool,
}

pub fn now_timestamps() -> (String, String) {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(1_700_000_000);
    let (y, mo, d, h, mi, s) = civil_from_unix(secs);
    let utc = format!("{:02}{:02}{:02}{:02}{:02}{:02}Z", y % 100, mo, d, h, mi, s);
    let pdf = format!("D:{y:04}{mo:02}{d:02}{h:02}{mi:02}{s:02}Z");
    (utc, pdf)
}

fn civil_from_unix(secs: u64) -> (u32, u32, u32, u32, u32, u32) {
    let days = (secs / 86_400) as i64;
    let rem = (secs % 86_400) as u32;
    let h = rem / 3600;
    let mi = (rem % 3600) / 60;
    let s = rem % 60;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u32;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    (year as u32, m, d, h, mi, s)
}

pub fn parse_x509_cert(der: &[u8]) -> Result<CertInfo, String> {
    let (tag, body, _) = read_tlv(der)?;
    if tag != 0x30 {
        return Err("certificate is not a DER SEQUENCE".into());
    }
    let (tbs_tag, tbs_body, _) = read_tlv(body)?;
    if tbs_tag != 0x30 {
        return Err("TBSCertificate is not a DER SEQUENCE".into());
    }
    let mut cur = tbs_body;
    let (first_tag, _, rest) = read_tlv(cur)?;
    if first_tag == 0xA0 {
        cur = rest;
    }
    let (ser_tag, ser_val, rest) = read_tlv(cur)?;
    if ser_tag != 0x02 {
        return Err("missing certificate serial number".into());
    }
    let serial_der = der_tlv(0x02, ser_val);
    let (_, _, rest) = read_tlv(rest)?;
    let (iss_tag, iss_val, rest) = read_tlv(rest)?;
    if iss_tag != 0x30 {
        return Err("missing certificate issuer".into());
    }
    let issuer_der = der_tlv(0x30, iss_val);
    let issuer_cn = extract_cn(iss_val).unwrap_or_else(|| "Unknown issuer".into());
    let (val_tag, val_body, rest) = read_tlv(rest)?;
    let not_after = if val_tag == 0x30 {
        let (_, _, after_nb) = read_tlv(val_body)?;
        let (na_tag, na_val, _) = read_tlv(after_nb)?;
        if na_tag == 0x17 || na_tag == 0x18 {
            Some(String::from_utf8_lossy(na_val).into_owned())
        } else {
            None
        }
    } else {
        None
    };
    let (sub_tag, sub_val, rest) = read_tlv(rest)?;
    if sub_tag != 0x30 {
        return Err("missing certificate subject".into());
    }
    let subject_cn = extract_cn(sub_val).unwrap_or_else(|| "Certificate signer".into());
    let mut is_ec = false;
    if let Ok((spki_tag, spki_body, _)) = read_tlv(rest) {
        if spki_tag == 0x30 {
            if let Ok((alg_tag, alg_body, _)) = read_tlv(spki_body) {
                if alg_tag == 0x30 {
                    if let Ok((oid_tag, oid_val, _)) = read_tlv(alg_body) {
                        if oid_tag == 0x06 && oid_val == encode_oid_body(&[1, 2, 840, 10045, 2, 1]) {
                            is_ec = true;
                        }
                    }
                }
            }
        }
    }
    let digest = Sha256::digest(der);
    let thumbprint: String = digest.iter().map(|b| format!("{b:02X}")).collect();
    Ok(CertInfo { subject_cn, issuer_cn, issuer_der, serial_der, not_after, thumbprint, is_ec })
}

fn extract_cn(name_seq_body: &[u8]) -> Option<String> {
    let cn_oid = encode_oid_body(OID_COMMON_NAME);
    let mut cur = name_seq_body;
    while !cur.is_empty() {
        let (set_tag, set_body, rest) = read_tlv(cur).ok()?;
        cur = rest;
        if set_tag != 0x31 {
            continue;
        }
        let mut rdn = set_body;
        while !rdn.is_empty() {
            let (atv_tag, atv_body, rdn_rest) = read_tlv(rdn).ok()?;
            rdn = rdn_rest;
            if atv_tag != 0x30 {
                continue;
            }
            let (oid_tag, oid_val, after_oid) = read_tlv(atv_body).ok()?;
            if oid_tag == 0x06 && oid_val == cn_oid {
                let (_, str_val, _) = read_tlv(after_oid).ok()?;
                return Some(String::from_utf8_lossy(str_val).into_owned());
            }
        }
    }
    None
}

pub fn build_pades_cms(
    content_hash: &[u8; 32],
    cert_der: &[u8],
    chain_der: &[Vec<u8>],
    utc_time: &str,
    algo: KeyAlgorithm,
    sign_fn: &DigestSigner<'_>,
) -> Result<Vec<u8>, String> {
    let cert = parse_x509_cert(cert_der)?;
    let cert_hash = Sha256::digest(cert_der);

    let attr_content_type = der_seq(&[der_oid(OID_CONTENT_TYPE), der_set(&[der_oid(OID_DATA)])]);
    let attr_signing_time = der_seq(&[der_oid(OID_SIGNING_TIME), der_set(&[der_tlv(0x17, utc_time.as_bytes())])]);
    let attr_message_digest = der_seq(&[der_oid(OID_MESSAGE_DIGEST), der_set(&[der_octet(content_hash)])]);
    let ess_cert_id_v2 = der_seq(&[der_octet(&cert_hash)]);
    let signing_cert_v2_val = der_seq(&[der_seq(&[ess_cert_id_v2])]);
    let attr_signing_cert_v2 = der_seq(&[der_oid(OID_SIGNING_CERT_V2), der_set(&[signing_cert_v2_val])]);

    let mut attrs = vec![attr_content_type, attr_signing_time, attr_message_digest, attr_signing_cert_v2];
    attrs.sort();

    let signed_attrs_for_hash = der_set(&attrs);
    let signed_attrs_digest = Sha256::digest(&signed_attrs_for_hash);
    let raw_sig = sign_fn(&signed_attrs_digest)?;

    let signed_attrs_implicit = der_tlv(0xA0, &concat_slices(&attrs));
    let sid = der_seq(&[cert.issuer_der, cert.serial_der]);
    let sha256_alg = der_seq(&[der_oid(OID_SHA256), der_tlv(0x05, &[])]);
    let sig_alg = match algo {
        KeyAlgorithm::RsaSha256 => der_seq(&[der_oid(OID_SHA256_WITH_RSA), der_tlv(0x05, &[])]),
        KeyAlgorithm::EcdsaSha256 => der_seq(&[der_oid(OID_ECDSA_WITH_SHA256)]),
    };

    let signer_info =
        der_seq(&[der_int_u64(1), sid, sha256_alg.clone(), signed_attrs_implicit, sig_alg, der_octet(&raw_sig)]);

    let mut all_certs = Vec::new();
    all_certs.extend_from_slice(cert_der);
    for extra in chain_der {
        all_certs.extend_from_slice(extra);
    }

    let signed_data = der_seq(&[
        der_int_u64(1),
        der_set(&[sha256_alg]),
        der_seq(&[der_oid(OID_DATA)]),
        der_tlv(0xA0, &all_certs),
        der_set(&[signer_info]),
    ]);

    Ok(der_seq(&[der_oid(OID_SIGNED_DATA), der_tlv(0xA0, &signed_data)]))
}

pub fn sign_pdf_incremental(
    original: &[u8],
    cert_der: &[u8],
    chain_der: &[Vec<u8>],
    algo: KeyAlgorithm,
    meta: &SigningMeta,
    sign_fn: &DigestSigner<'_>,
) -> Result<(Vec<u8>, PdfSignatureInfo), String> {
    let doc = Document::load_mem(original).map_err(|e| format!("could not read PDF: {e}"))?;
    let cert = parse_x509_cert(cert_der)?;
    let prev_xref = find_last_startxref(original)?;
    let root_id = doc.trailer.get(b"Root").and_then(Object::as_reference).map_err(|e| e.to_string())?;
    let pages = doc.get_pages();
    let target_page_num = meta.visible.as_ref().map(|v| v.page).unwrap_or(1);
    let page_id = *pages.get(&target_page_num).or_else(|| pages.values().next()).ok_or("PDF has no pages")?;

    let mut next_id = doc.max_id.max(
        doc.trailer.get(b"Size").ok().and_then(|o| o.as_i64().ok()).and_then(|v| u32::try_from(v).ok()).unwrap_or(1),
    ) + 1;
    let mut alloc = || {
        let id = next_id;
        next_id += 1;
        id
    };

    let sig_id = alloc();
    let widget_id = alloc();
    let ap_id = if meta.visible.is_some() { Some(alloc()) } else { None };
    let font_id = if meta.visible.is_some() { Some(alloc()) } else { None };
    let field_name = format!("EzSig_{}", &cert.thumbprint[..8]);

    let mut out = original.to_vec();
    if !out.ends_with(b"\n") {
        out.push(b'\n');
    }

    let mut offsets: BTreeMap<u32, usize> = BTreeMap::new();

    offsets.insert(sig_id, out.len());
    let reason_part = meta
        .reason
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(|s| format!("/Reason ({}) ", pdf_escape(s)))
        .unwrap_or_default();
    let loc_part = meta
        .location
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(|s| format!("/Location ({}) ", pdf_escape(s)))
        .unwrap_or_default();
    let sig_prefix = format!(
        "{sig_id} 0 obj\n<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /ETSI.CAdES.detached /Name ({}) {reason_part}{loc_part}/M ({}) /ByteRange ",
        pdf_escape(&cert.subject_cn),
        pdf_escape(&meta.pdf_date),
    );
    out.extend_from_slice(sig_prefix.as_bytes());
    let br_pos = out.len();
    out.extend_from_slice(BYTERANGE_PLACEHOLDER);
    out.extend_from_slice(b" /Contents <");
    let contents_hex_start = out.len();
    out.resize(out.len() + CONTENTS_HEX_LEN, b'0');
    let contents_hex_end = out.len();
    out.extend_from_slice(b"> >>\nendobj\n");

    if let (Some(vis), Some(ap), Some(fid)) = (&meta.visible, ap_id, font_id) {
        offsets.insert(fid, out.len());
        let font_obj = format!("{fid} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
        out.extend_from_slice(font_obj.as_bytes());

        let w = vis.width.max(120.0);
        let h = vis.height.max(38.0);
        let line1 = format!("Digitally signed by {}", ascii_clean(&cert.subject_cn));
        let line2 = match meta.reason.as_deref().filter(|s| !s.trim().is_empty()) {
            Some(r) => format!("{} - {}", &meta.pdf_date[2..10], ascii_clean(r)),
            None => format!("Date: {}", &meta.pdf_date[2..10]),
        };
        let stream_body = format!(
            "q 0.98 0.98 0.99 rg 0 0 {w:.2} {h:.2} re f 0.85 0.22 0.21 RG 1 w 0.5 0.5 {:.2} {:.2} re S Q\n\
             BT /F1 8.5 Tf 0.12 0.12 0.14 rg 6 {:.2} Td ({}) Tj 0 -11 Td /F1 7.2 Tf 0.35 0.35 0.40 rg ({}) Tj ET\n",
            w - 1.0,
            h - 1.0,
            (h - 14.0).max(14.0),
            pdf_escape(&line1),
            pdf_escape(&line2),
        );
        offsets.insert(ap, out.len());
        let ap_obj = format!(
            "{ap} 0 obj\n<< /Type /XObject /Subtype /Form /BBox [0 0 {w:.2} {h:.2}] /Resources << /Font << /F1 {fid} 0 R >> >> /Length {} >>\nstream\n{stream_body}endstream\nendobj\n",
            stream_body.len(),
        );
        out.extend_from_slice(ap_obj.as_bytes());
    }

    let rect_str = match &meta.visible {
        Some(v) => format!("[{:.2} {:.2} {:.2} {:.2}]", v.x, v.y, v.x + v.width.max(120.0), v.y + v.height.max(38.0)),
        None => String::from("[0 0 0 0]"),
    };
    let ap_entry = ap_id.map(|id| format!(" /AP << /N {id} 0 R >>")).unwrap_or_default();
    offsets.insert(widget_id, out.len());
    let widget_obj = format!(
        "{widget_id} 0 obj\n<< /Type /Annot /Subtype /Widget /FT /Sig /T ({}) /V {sig_id} 0 R /P {} 0 R /F 132 /Rect {rect_str}{ap_entry} >>\nendobj\n",
        pdf_escape(&field_name),
        page_id.0,
    );
    out.extend_from_slice(widget_obj.as_bytes());

    let mut page_dict = doc.get_dictionary(page_id).map_err(|e| e.to_string())?.clone();
    let mut annots = match page_dict.get(b"Annots").ok() {
        Some(Object::Array(a)) => a.clone(),
        Some(Object::Reference(r)) => {
            doc.get_object(*r).ok().and_then(|o| o.as_array().ok()).cloned().unwrap_or_default()
        }
        _ => Vec::new(),
    };
    annots.push(Object::Reference((widget_id, 0)));
    page_dict.set("Annots", Object::Array(annots));
    offsets.insert(page_id.0, out.len());
    write_indirect_object(&mut out, page_id, &Object::Dictionary(page_dict))?;

    let mut catalog = doc.get_dictionary(root_id).map_err(|e| e.to_string())?.clone();
    let mut acro = match catalog.get(b"AcroForm").ok() {
        Some(Object::Dictionary(d)) => d.clone(),
        Some(Object::Reference(r)) => doc.get_dictionary(*r).ok().cloned().unwrap_or_default(),
        _ => lopdf::Dictionary::new(),
    };
    let mut fields = match acro.get(b"Fields").ok() {
        Some(Object::Array(a)) => a.clone(),
        Some(Object::Reference(r)) => {
            doc.get_object(*r).ok().and_then(|o| o.as_array().ok()).cloned().unwrap_or_default()
        }
        _ => Vec::new(),
    };
    fields.push(Object::Reference((widget_id, 0)));
    acro.set("Fields", Object::Array(fields));
    acro.set("SigFlags", 3);
    catalog.set("AcroForm", Object::Dictionary(acro));
    offsets.insert(root_id.0, out.len());
    write_indirect_object(&mut out, root_id, &Object::Dictionary(catalog))?;

    let use_xref_stream =
        matches!(doc.reference_table.cross_reference_type, lopdf::xref::XrefType::CrossReferenceStream);
    if use_xref_stream {
        let xref_id = alloc();
        let xref_offset = out.len();
        offsets.insert(xref_id, xref_offset);
        let size = next_id;
        let mut index_str = String::new();
        let mut stream_bytes = Vec::with_capacity(offsets.len() * 7);
        for (&id, &off) in &offsets {
            index_str.push_str(&format!("{id} 1 "));
            stream_bytes.push(1u8);
            stream_bytes.extend_from_slice(&(off as u32).to_be_bytes());
            stream_bytes.extend_from_slice(&0u16.to_be_bytes());
        }
        let info_part = doc
            .trailer
            .get(b"Info")
            .ok()
            .and_then(|o| o.as_reference().ok())
            .map(|(i, g)| format!(" /Info {i} {g} R"))
            .unwrap_or_default();
        let header = format!(
            "{xref_id} 0 obj\n<< /Type /XRef /Size {size} /W [1 4 2] /Index [{index_str}] /Root {} {} R{info_part} /Prev {prev_xref} /Length {} >>\nstream\n",
            root_id.0,
            root_id.1,
            stream_bytes.len(),
        );
        out.extend_from_slice(header.as_bytes());
        out.extend_from_slice(&stream_bytes);
        out.extend_from_slice(b"\nendstream\nendobj\n");
        out.extend_from_slice(format!("startxref\n{xref_offset}\n%%EOF\n").as_bytes());
    } else {
        let xref_offset = out.len();
        let size = next_id;
        out.extend_from_slice(b"xref\n");
        for (&id, &off) in &offsets {
            out.extend_from_slice(format!("{id} 1\n{off:010} 00000 n \n").as_bytes());
        }
        let info_part = doc
            .trailer
            .get(b"Info")
            .ok()
            .and_then(|o| o.as_reference().ok())
            .map(|(i, g)| format!(" /Info {i} {g} R"))
            .unwrap_or_default();
        let trailer = format!(
            "trailer\n<< /Size {size} /Root {} {} R{info_part} /Prev {prev_xref} >>\nstartxref\n{xref_offset}\n%%EOF\n",
            root_id.0, root_id.1,
        );
        out.extend_from_slice(trailer.as_bytes());
    }

    let range1_len = contents_hex_start - 1;
    let range2_start = contents_hex_end + 1;
    let range2_len = out.len() - range2_start;
    let br_text = format!("[0 {range1_len} {range2_start} {range2_len}]");
    if br_text.len() > BYTERANGE_PLACEHOLDER.len() {
        return Err("ByteRange overflow".into());
    }
    for i in 0..BYTERANGE_PLACEHOLDER.len() {
        out[br_pos + i] = *br_text.as_bytes().get(i).unwrap_or(&b' ');
    }

    let mut hasher = Sha256::new();
    hasher.update(&out[0..range1_len]);
    hasher.update(&out[range2_start..range2_start + range2_len]);
    let content_hash: [u8; 32] = hasher.finalize().into();

    let cms = build_pades_cms(&content_hash, cert_der, chain_der, &meta.utc_timestamp, algo, sign_fn)?;
    if cms.len() * 2 > CONTENTS_HEX_LEN {
        return Err("CMS signature exceeds reserved PDF /Contents slot".into());
    }
    let hex_chars: Vec<u8> = cms.iter().flat_map(|b| [hex_nibble(b >> 4), hex_nibble(b & 0x0F)]).collect();
    out[contents_hex_start..contents_hex_start + hex_chars.len()].copy_from_slice(&hex_chars);

    let info = PdfSignatureInfo {
        field_name,
        signer: cert.subject_cn,
        issuer: cert.issuer_cn,
        reason: meta.reason.clone().filter(|s| !s.trim().is_empty()),
        location: meta.location.clone().filter(|s| !s.trim().is_empty()),
        signing_time: Some(meta.pdf_date.clone()),
        sub_filter: Some("ETSI.CAdES.detached".into()),
        thumbprint: Some(cert.thumbprint),
        is_pades: true,
        covers_whole_file: true,
        digest_matches: true,
        status: "intact".into(),
    };
    Ok((out, info))
}

pub fn inspect_pdf_signatures(bytes: &[u8]) -> Result<Vec<PdfSignatureInfo>, String> {
    let doc = Document::load_mem(bytes).map_err(|e| format!("could not read PDF: {e}"))?;
    let mut field_names: BTreeMap<ObjectId, String> = BTreeMap::new();
    for obj in doc.objects.values() {
        if let Ok(dict) = obj.as_dict() {
            if dict.get(b"FT").ok().and_then(|o| o.as_name().ok()) == Some(b"Sig") {
                if let Ok(v_ref) = dict.get(b"V").and_then(Object::as_reference) {
                    if let Ok(t) = dict.get(b"T").and_then(Object::as_str) {
                        field_names.insert(v_ref, String::from_utf8_lossy(t).into_owned());
                    }
                }
            }
        }
    }

    let mut results = Vec::new();
    for (&id, obj) in &doc.objects {
        let Ok(dict) = obj.as_dict() else { continue };
        let is_sig = dict.get(b"Type").ok().and_then(|o| o.as_name().ok()) == Some(b"Sig")
            || (dict.has(b"ByteRange") && dict.has(b"Contents"));
        if !is_sig {
            continue;
        }
        let field_name = field_names.get(&id).cloned().unwrap_or_else(|| format!("Signature {}", results.len() + 1));
        let dict_name =
            dict.get(b"Name").ok().and_then(|o| o.as_str().ok()).map(|b| String::from_utf8_lossy(b).into_owned());
        let reason =
            dict.get(b"Reason").ok().and_then(|o| o.as_str().ok()).map(|b| String::from_utf8_lossy(b).into_owned());
        let location =
            dict.get(b"Location").ok().and_then(|o| o.as_str().ok()).map(|b| String::from_utf8_lossy(b).into_owned());
        let signing_time =
            dict.get(b"M").ok().and_then(|o| o.as_str().ok()).map(|b| String::from_utf8_lossy(b).into_owned());
        let sub_filter =
            dict.get(b"SubFilter").ok().and_then(|o| o.as_name().ok()).map(|b| String::from_utf8_lossy(b).into_owned());

        let byte_range: Option<[usize; 4]> =
            dict.get(b"ByteRange").ok().and_then(|o| o.as_array().ok()).filter(|a| a.len() == 4).and_then(|a| {
                Some([
                    usize::try_from(a[0].as_i64().ok()?).ok()?,
                    usize::try_from(a[1].as_i64().ok()?).ok()?,
                    usize::try_from(a[2].as_i64().ok()?).ok()?,
                    usize::try_from(a[3].as_i64().ok()?).ok()?,
                ])
            });
        let contents = dict.get(b"Contents").ok().and_then(|o| o.as_str().ok()).unwrap_or(&[]);

        let mut covers_whole_file = false;
        let mut actual_digest: Option<[u8; 32]> = None;
        if let Some([o1, l1, o2, l2]) = byte_range {
            if let (Some(e1), Some(e2)) = (o1.checked_add(l1), o2.checked_add(l2)) {
                if o1 == 0 && e1 < o2 && e2 <= bytes.len() {
                    let tail = &bytes[e2..];
                    covers_whole_file = tail.iter().all(|b| b.is_ascii_whitespace());
                    let mut h = Sha256::new();
                    h.update(&bytes[o1..e1]);
                    h.update(&bytes[o2..e2]);
                    actual_digest = Some(h.finalize().into());
                }
            }
        }

        let parsed = inspect_cms_signed_data(contents);
        let signer = parsed
            .as_ref()
            .and_then(|p| p.cert.as_ref().map(|c| c.subject_cn.clone()))
            .or(dict_name)
            .unwrap_or_else(|| "Unknown signer".into());
        let issuer = parsed.as_ref().and_then(|p| p.cert.as_ref().map(|c| c.issuer_cn.clone())).unwrap_or_default();
        let thumbprint = parsed.as_ref().and_then(|p| p.cert.as_ref().map(|c| c.thumbprint.clone()));
        let is_pades = parsed.as_ref().map(|p| p.has_signing_cert_v2).unwrap_or(false)
            || sub_filter.as_deref() == Some("ETSI.CAdES.detached");

        let digest_matches = match (actual_digest, parsed.as_ref().and_then(|p| p.message_digest.as_deref())) {
            (Some(actual), Some(expected)) if expected.len() == 32 => actual.as_slice() == expected,
            _ => false,
        };
        let status = if parsed.as_ref().and_then(|p| p.message_digest.as_ref()).is_some() {
            if digest_matches && covers_whole_file {
                "intact"
            } else {
                "modified"
            }
        } else {
            "unknown"
        };

        results.push(PdfSignatureInfo {
            field_name,
            signer,
            issuer,
            reason,
            location,
            signing_time,
            sub_filter,
            thumbprint,
            is_pades,
            covers_whole_file,
            digest_matches,
            status: status.into(),
        });
    }

    Ok(results)
}

struct ParsedCms {
    cert: Option<CertInfo>,
    message_digest: Option<Vec<u8>>,
    has_signing_cert_v2: bool,
}

fn inspect_cms_signed_data(raw: &[u8]) -> Option<ParsedCms> {
    let (tag, body, _) = read_tlv(raw).ok()?;
    if tag != 0x30 {
        return None;
    }
    let (oid_tag, oid_val, rest) = read_tlv(body).ok()?;
    if oid_tag != 0x06 || oid_val != encode_oid_body(OID_SIGNED_DATA) {
        return None;
    }
    let (ctx_tag, ctx_body, _) = read_tlv(rest).ok()?;
    if ctx_tag != 0xA0 {
        return None;
    }
    let (sd_tag, mut cur, _) = read_tlv(ctx_body).ok()?;
    if sd_tag != 0x30 {
        return None;
    }
    let (_, _, rest) = read_tlv(cur).ok()?;
    let (_, _, rest) = read_tlv(rest).ok()?;
    let (_, _, rest) = read_tlv(rest).ok()?;
    cur = rest;

    let mut cert = None;
    let mut signer_infos_body: &[u8] = &[];
    while !cur.is_empty() {
        let (t, v, r) = read_tlv(cur).ok()?;
        cur = r;
        if t == 0xA0 && cert.is_none() {
            if let Ok((ct, cb, _)) = read_tlv(v) {
                if ct == 0x30 {
                    let full = der_tlv(0x30, cb);
                    cert = parse_x509_cert(&full).ok();
                }
            }
        } else if t == 0x31 {
            signer_infos_body = v;
        }
    }

    let mut message_digest = None;
    let mut has_signing_cert_v2 = false;
    if let Ok((si_tag, si_body, _)) = read_tlv(signer_infos_body) {
        if si_tag == 0x30 {
            let mut s = si_body;
            let md_oid = encode_oid_body(OID_MESSAGE_DIGEST);
            let sc2_oid = encode_oid_body(OID_SIGNING_CERT_V2);
            while !s.is_empty() {
                let Ok((t, v, r)) = read_tlv(s) else { break };
                s = r;
                if t == 0xA0 {
                    let mut attrs = v;
                    while !attrs.is_empty() {
                        let Ok((at, av, ar)) = read_tlv(attrs) else { break };
                        attrs = ar;
                        if at != 0x30 {
                            continue;
                        }
                        if let Ok((ot, ov, val_rest)) = read_tlv(av) {
                            if ot == 0x06 && ov == md_oid {
                                if let Ok((0x31, sv, _)) = read_tlv(val_rest) {
                                    if let Ok((0x04, oct, _)) = read_tlv(sv) {
                                        message_digest = Some(oct.to_vec());
                                    }
                                }
                            } else if ot == 0x06 && ov == sc2_oid {
                                has_signing_cert_v2 = true;
                            }
                        }
                    }
                }
            }
        }
    }

    Some(ParsedCms { cert, message_digest, has_signing_cert_v2 })
}

#[cfg(any(not(windows), test))]
pub fn rsa_sign_sha256_pkcs1_key(pkcs1_or_pkcs8_der: &[u8], sha256_digest: &[u8; 32]) -> Result<Vec<u8>, String> {
    let rsa_der = unwrap_pkcs8_rsa(pkcs1_or_pkcs8_der).unwrap_or(pkcs1_or_pkcs8_der);
    let (tag, mut cur, _) = read_tlv(rsa_der)?;
    if tag != 0x30 {
        return Err("RSA key is not a DER SEQUENCE".into());
    }
    let mut ints = Vec::new();
    while !cur.is_empty() && ints.len() < 9 {
        let (t, v, r) = read_tlv(cur)?;
        cur = r;
        if t != 0x02 {
            break;
        }
        ints.push(v);
    }
    if ints.len() < 4 {
        return Err("RSA private key is incomplete".into());
    }
    let n = BigUint::from_be_bytes(ints[1]);
    let d = BigUint::from_be_bytes(ints[3]);
    let k = n.byte_len();
    if k < 64 {
        return Err("RSA modulus too small".into());
    }
    let digest_info = der_seq(&[der_seq(&[der_oid(OID_SHA256), der_tlv(0x05, &[])]), der_octet(sha256_digest)]);
    if k < digest_info.len() + 11 {
        return Err("RSA key too small for SHA-256 DigestInfo".into());
    }
    let ps_len = k - digest_info.len() - 3;
    let mut em = Vec::with_capacity(k);
    em.push(0x00);
    em.push(0x01);
    em.resize(2 + ps_len, 0xFF);
    em.push(0x00);
    em.extend_from_slice(&digest_info);

    let m = BigUint::from_be_bytes(&em);
    let sig = if ints.len() >= 9 {
        let p = BigUint::from_be_bytes(ints[4]);
        let q = BigUint::from_be_bytes(ints[5]);
        let dp = BigUint::from_be_bytes(ints[6]);
        let dq = BigUint::from_be_bytes(ints[7]);
        let qinv = BigUint::from_be_bytes(ints[8]);
        let s1 = m.rem(&p).mod_pow(&dp, &p);
        let s2 = m.rem(&q).mod_pow(&dq, &q);
        let diff = if s1.cmp_val(&s2).is_ge() { s1.sub(&s2) } else { s1.add(&p).sub(&s2) };
        let h = diff.mul(&qinv).rem(&p);
        s2.add(&h.mul(&q))
    } else {
        m.mod_pow(&d, &n)
    };
    Ok(sig.to_be_bytes_padded(k))
}

#[cfg(any(not(windows), test))]
fn unwrap_pkcs8_rsa(der: &[u8]) -> Option<&[u8]> {
    let (0x30, body, _) = read_tlv(der).ok()? else { return None };
    let (0x02, _, rest) = read_tlv(body).ok()? else { return None };
    let (0x30, alg_body, rest) = read_tlv(rest).ok()? else { return None };
    let (0x06, oid_val, _) = read_tlv(alg_body).ok()? else { return None };
    if oid_val != encode_oid_body(OID_RSA_ENCRYPTION) {
        return None;
    }
    let (0x04, key_octets, _) = read_tlv(rest).ok()? else { return None };
    Some(key_octets)
}

fn write_indirect_object(out: &mut Vec<u8>, id: ObjectId, obj: &Object) -> Result<(), String> {
    out.extend_from_slice(format!("{} {} obj\n", id.0, id.1).as_bytes());
    write_pdf_object(out, obj);
    out.extend_from_slice(b"\nendobj\n");
    Ok(())
}

fn write_pdf_object(out: &mut Vec<u8>, obj: &Object) {
    match obj {
        Object::Null => out.extend_from_slice(b"null"),
        Object::Boolean(b) => out.extend_from_slice(if *b { b"true" } else { b"false" }),
        Object::Integer(i) => out.extend_from_slice(i.to_string().as_bytes()),
        Object::Real(r) => out.extend_from_slice(format!("{r}").as_bytes()),
        Object::Name(n) => {
            out.push(b'/');
            for &b in n {
                if (0x21..=0x7E).contains(&b) && !b"#()<>[]{}/%".contains(&b) {
                    out.push(b);
                } else {
                    out.extend_from_slice(format!("#{b:02X}").as_bytes());
                }
            }
        }
        Object::String(bytes, lopdf::StringFormat::Hexadecimal) => {
            out.push(b'<');
            for &b in bytes {
                out.push(hex_nibble(b >> 4));
                out.push(hex_nibble(b & 0x0F));
            }
            out.push(b'>');
        }
        Object::String(bytes, lopdf::StringFormat::Literal) => {
            out.push(b'(');
            for &b in bytes {
                match b {
                    b'\\' | b'(' | b')' => {
                        out.push(b'\\');
                        out.push(b);
                    }
                    b'\r' => out.extend_from_slice(b"\\r"),
                    b'\n' => out.extend_from_slice(b"\\n"),
                    _ => out.push(b),
                }
            }
            out.push(b')');
        }
        Object::Array(arr) => {
            out.push(b'[');
            for (i, item) in arr.iter().enumerate() {
                if i > 0 {
                    out.push(b' ');
                }
                write_pdf_object(out, item);
            }
            out.push(b']');
        }
        Object::Dictionary(dict) => {
            out.extend_from_slice(b"<<");
            for (k, v) in dict.iter() {
                out.push(b' ');
                write_pdf_object(out, &Object::Name(k.clone()));
                out.push(b' ');
                write_pdf_object(out, v);
            }
            out.extend_from_slice(b" >>");
        }
        Object::Reference((id, gen_num)) => {
            out.extend_from_slice(format!("{id} {gen_num} R").as_bytes());
        }
        Object::Stream(s) => {
            write_pdf_object(out, &Object::Dictionary(s.dict.clone()));
            out.extend_from_slice(b"\nstream\n");
            out.extend_from_slice(&s.content);
            out.extend_from_slice(b"\nendstream");
        }
    }
}

fn find_last_startxref(bytes: &[u8]) -> Result<usize, String> {
    let needle = b"startxref";
    let pos = bytes
        .windows(needle.len())
        .rposition(|w| w == needle)
        .ok_or_else(|| String::from("PDF has no startxref marker"))?;
    let tail = &bytes[pos + needle.len()..];
    let s = String::from_utf8_lossy(tail);
    let token = s.split_whitespace().next().ok_or_else(|| String::from("missing startxref offset"))?;
    token.parse::<usize>().map_err(|e| format!("invalid startxref offset: {e}"))
}

fn hex_nibble(n: u8) -> u8 {
    if n < 10 {
        b'0' + n
    } else {
        b'A' + (n - 10)
    }
}

fn pdf_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '(' => out.push_str("\\("),
            ')' => out.push_str("\\)"),
            '\r' | '\n' => out.push(' '),
            ch if ch.is_ascii() && !ch.is_ascii_control() => out.push(ch),
            _ => out.push('?'),
        }
    }
    out
}

fn ascii_clean(s: &str) -> String {
    s.chars().map(|c| if c.is_ascii() && !c.is_ascii_control() { c } else { ' ' }).collect()
}

fn concat_slices(items: &[Vec<u8>]) -> Vec<u8> {
    let total: usize = items.iter().map(Vec::len).sum();
    let mut out = Vec::with_capacity(total);
    for it in items {
        out.extend_from_slice(it);
    }
    out
}

pub fn der_tlv(tag: u8, body: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(body.len() + 6);
    out.push(tag);
    let len = body.len();
    if len < 0x80 {
        out.push(len as u8);
    } else {
        let mut len_bytes = Vec::new();
        let mut n = len;
        while n > 0 {
            len_bytes.push((n & 0xFF) as u8);
            n >>= 8;
        }
        len_bytes.reverse();
        out.push(0x80 | (len_bytes.len() as u8));
        out.extend_from_slice(&len_bytes);
    }
    out.extend_from_slice(body);
    out
}

pub fn der_seq(items: &[Vec<u8>]) -> Vec<u8> {
    der_tlv(0x30, &concat_slices(items))
}

pub fn der_set(items: &[Vec<u8>]) -> Vec<u8> {
    der_tlv(0x31, &concat_slices(items))
}

pub fn der_octet(data: &[u8]) -> Vec<u8> {
    der_tlv(0x04, data)
}

pub fn der_int_u64(v: u64) -> Vec<u8> {
    let mut bytes = Vec::new();
    let mut n = v;
    if n == 0 {
        bytes.push(0);
    } else {
        while n > 0 {
            bytes.push((n & 0xFF) as u8);
            n >>= 8;
        }
        bytes.reverse();
        if bytes[0] & 0x80 != 0 {
            bytes.insert(0, 0);
        }
    }
    der_tlv(0x02, &bytes)
}

pub fn der_oid(arcs: &[u32]) -> Vec<u8> {
    der_tlv(0x06, &encode_oid_body(arcs))
}

fn encode_oid_body(arcs: &[u32]) -> Vec<u8> {
    let mut out = Vec::new();
    if arcs.len() < 2 {
        return out;
    }
    out.push((arcs[0] * 40 + arcs[1]) as u8);
    for &arc in &arcs[2..] {
        let mut buf = [0u8; 6];
        let mut idx = 0;
        let mut n = arc;
        buf[idx] = (n & 0x7F) as u8;
        idx += 1;
        n >>= 7;
        while n > 0 {
            buf[idx] = ((n & 0x7F) as u8) | 0x80;
            idx += 1;
            n >>= 7;
        }
        for i in (0..idx).rev() {
            out.push(buf[i]);
        }
    }
    out
}

pub fn read_tlv(input: &[u8]) -> Result<(u8, &[u8], &[u8]), String> {
    if input.len() < 2 {
        return Err("truncated DER element".into());
    }
    let tag = input[0];
    let first_len = input[1];
    let (len, offset) = if first_len < 0x80 {
        (first_len as usize, 2)
    } else {
        let count = (first_len & 0x7F) as usize;
        if count == 0 || count > 4 || input.len() < 2 + count {
            return Err("unsupported DER length".into());
        }
        let mut len = 0usize;
        for &b in &input[2..2 + count] {
            len = (len << 8) | usize::from(b);
        }
        (len, 2 + count)
    };
    let end = offset.checked_add(len).ok_or("DER length overflow")?;
    if end > input.len() {
        return Err("DER element exceeds input".into());
    }
    Ok((tag, &input[offset..end], &input[end..]))
}

#[cfg(any(not(windows), test))]
#[derive(Clone, Debug, PartialEq, Eq)]
struct BigUint {
    limbs: Vec<u32>,
}

#[cfg(any(not(windows), test))]
impl BigUint {
    fn zero() -> Self {
        Self { limbs: Vec::new() }
    }

    fn one() -> Self {
        Self { limbs: vec![1] }
    }

    fn trim(&mut self) {
        while self.limbs.last() == Some(&0) {
            self.limbs.pop();
        }
    }

    fn from_be_bytes(bytes: &[u8]) -> Self {
        let start = bytes.iter().position(|&b| b != 0).unwrap_or(bytes.len());
        let trimmed = &bytes[start..];
        let mut limbs = Vec::with_capacity(trimmed.len().div_ceil(4));
        let mut idx = trimmed.len();
        while idx > 0 {
            let lo = idx.saturating_sub(4);
            let mut val = 0u32;
            for &b in &trimmed[lo..idx] {
                val = (val << 8) | u32::from(b);
            }
            limbs.push(val);
            idx = lo;
        }
        let mut out = Self { limbs };
        out.trim();
        out
    }

    fn byte_len(&self) -> usize {
        if self.limbs.is_empty() {
            return 0;
        }
        let top = *self.limbs.last().unwrap();
        let top_bytes = (32 - top.leading_zeros() as usize).div_ceil(8);
        (self.limbs.len() - 1) * 4 + top_bytes
    }

    fn bit_len(&self) -> usize {
        if self.limbs.is_empty() {
            return 0;
        }
        let top = *self.limbs.last().unwrap();
        (self.limbs.len() - 1) * 32 + (32 - top.leading_zeros() as usize)
    }

    fn bit(&self, i: usize) -> bool {
        let limb = i / 32;
        if limb >= self.limbs.len() {
            return false;
        }
        ((self.limbs[limb] >> (i % 32)) & 1) != 0
    }

    fn to_be_bytes_padded(&self, len: usize) -> Vec<u8> {
        let mut out = vec![0u8; len];
        let mut pos = len;
        for &limb in &self.limbs {
            for b in limb.to_le_bytes() {
                if pos == 0 {
                    break;
                }
                pos -= 1;
                out[pos] = b;
            }
        }
        out
    }

    fn cmp_val(&self, other: &Self) -> std::cmp::Ordering {
        if self.limbs.len() != other.limbs.len() {
            return self.limbs.len().cmp(&other.limbs.len());
        }
        for i in (0..self.limbs.len()).rev() {
            if self.limbs[i] != other.limbs[i] {
                return self.limbs[i].cmp(&other.limbs[i]);
            }
        }
        std::cmp::Ordering::Equal
    }

    fn add(&self, other: &Self) -> Self {
        let n = self.limbs.len().max(other.limbs.len());
        let mut limbs = Vec::with_capacity(n + 1);
        let mut carry = 0u64;
        for i in 0..n {
            let a = u64::from(*self.limbs.get(i).unwrap_or(&0));
            let b = u64::from(*other.limbs.get(i).unwrap_or(&0));
            let s = a + b + carry;
            limbs.push(s as u32);
            carry = s >> 32;
        }
        if carry > 0 {
            limbs.push(carry as u32);
        }
        let mut out = Self { limbs };
        out.trim();
        out
    }

    fn sub(&self, other: &Self) -> Self {
        let mut limbs = Vec::with_capacity(self.limbs.len());
        let mut borrow = 0i64;
        for (i, &limb) in self.limbs.iter().enumerate() {
            let a = i64::from(limb);
            let b = i64::from(*other.limbs.get(i).unwrap_or(&0));
            let mut diff = a - b - borrow;
            if diff < 0 {
                diff += 1i64 << 32;
                borrow = 1;
            } else {
                borrow = 0;
            }
            limbs.push(diff as u32);
        }
        let mut out = Self { limbs };
        out.trim();
        out
    }

    fn mul(&self, other: &Self) -> Self {
        if self.limbs.is_empty() || other.limbs.is_empty() {
            return Self::zero();
        }
        let mut limbs = vec![0u32; self.limbs.len() + other.limbs.len()];
        for (i, &a) in self.limbs.iter().enumerate() {
            let mut carry = 0u64;
            for (j, &b) in other.limbs.iter().enumerate() {
                let prod = u64::from(a) * u64::from(b) + u64::from(limbs[i + j]) + carry;
                limbs[i + j] = prod as u32;
                carry = prod >> 32;
            }
            limbs[i + other.limbs.len()] = carry as u32;
        }
        let mut out = Self { limbs };
        out.trim();
        out
    }

    fn shl1_add_bit(&mut self, bit: bool) {
        let mut carry = u32::from(bit);
        for limb in &mut self.limbs {
            let next = *limb >> 31;
            *limb = (*limb << 1) | carry;
            carry = next;
        }
        if carry != 0 {
            self.limbs.push(carry);
        }
    }

    fn rem(&self, modulus: &Self) -> Self {
        if self.cmp_val(modulus).is_lt() {
            return self.clone();
        }
        let mut r = Self::zero();
        for i in (0..self.bit_len()).rev() {
            r.shl1_add_bit(self.bit(i));
            if r.cmp_val(modulus).is_ge() {
                r = r.sub(modulus);
            }
        }
        r
    }

    fn mod_pow(&self, exp: &Self, modulus: &Self) -> Self {
        let mut res = Self::one();
        let mut base = self.rem(modulus);
        for i in 0..exp.bit_len() {
            if exp.bit(i) {
                res = res.mul(&base).rem(modulus);
            }
            base = base.mul(&base).rem(modulus);
        }
        res
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use lopdf::{dictionary, Stream};

    fn test_self_signed_cert_and_key() -> (Vec<u8>, Vec<u8>) {
        let p = BigUint::from_be_bytes(&[
            0xD7, 0x7A, 0x3C, 0x91, 0x5B, 0x0E, 0x4F, 0x62, 0x89, 0x13, 0xA4, 0xC5, 0x71, 0x22, 0x6D, 0x8B, 0x39, 0x41,
            0xE0, 0x5F, 0x12, 0x9C, 0x34, 0x77, 0x88, 0x99, 0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0x65,
        ]);
        let q = BigUint::from_be_bytes(&[
            0xE1, 0x53, 0x79, 0x2B, 0x44, 0x61, 0x98, 0x3A, 0xC7, 0x2F, 0x11, 0x84, 0x5D, 0x90, 0x73, 0x2E, 0x6B, 0x49,
            0x18, 0xA2, 0x55, 0x77, 0x99, 0x13, 0x24, 0x35, 0x46, 0x57, 0x68, 0x79, 0x8A, 0x5B,
        ]);
        let n = p.mul(&q);
        let n_bytes = n.to_be_bytes_padded(n.byte_len());
        let mut n_der = n_bytes.clone();
        if n_der[0] & 0x80 != 0 {
            n_der.insert(0, 0);
        }
        let rsa_key = der_seq(&[der_int_u64(0), der_tlv(0x02, &n_der), der_int_u64(65537), der_int_u64(3)]);

        let name = der_seq(&[der_set(&[der_seq(&[der_oid(OID_COMMON_NAME), der_tlv(0x0C, b"Alice Tester")])])]);
        let validity = der_seq(&[der_tlv(0x17, b"260101000000Z"), der_tlv(0x17, b"360101000000Z")]);
        let spki =
            der_seq(&[der_seq(&[der_oid(OID_RSA_ENCRYPTION), der_tlv(0x05, &[])]), der_tlv(0x03, &[0x00, 0x30, 0x00])]);
        let tbs = der_seq(&[
            der_tlv(0xA0, &der_int_u64(2)),
            der_int_u64(42),
            der_seq(&[der_oid(OID_SHA256_WITH_RSA), der_tlv(0x05, &[])]),
            name.clone(),
            validity,
            name,
            spki,
        ]);
        let cert = der_seq(&[
            tbs,
            der_seq(&[der_oid(OID_SHA256_WITH_RSA), der_tlv(0x05, &[])]),
            der_tlv(0x03, &[0x00, 0x01, 0x02, 0x03]),
        ]);
        (cert, rsa_key)
    }

    pub(crate) fn minimal_pdf_bytes() -> Vec<u8> {
        let mut doc = Document::with_version("1.7");
        let pages_id = doc.new_object_id();
        let content_id =
            doc.add_object(Stream::new(dictionary! {}, b"BT /F1 12 Tf 72 720 Td (Contract) Tj ET".to_vec()));
        let font_id = doc.add_object(dictionary! {
            "Type" => "Font",
            "Subtype" => "Type1",
            "BaseFont" => "Helvetica",
        });
        let page_id = doc.add_object(dictionary! {
            "Type" => "Page",
            "Parent" => pages_id,
            "MediaBox" => vec![0.into(), 0.into(), 595.into(), 842.into()],
            "Contents" => content_id,
            "Resources" => dictionary! { "Font" => dictionary! { "F1" => font_id } },
        });
        doc.objects.insert(
            pages_id,
            Object::Dictionary(dictionary! {
                "Type" => "Pages",
                "Kids" => vec![page_id.into()],
                "Count" => 1,
            }),
        );
        let catalog = doc.add_object(dictionary! { "Type" => "Catalog", "Pages" => pages_id });
        doc.trailer.set("Root", catalog);
        let mut out = Vec::new();
        doc.save_to(&mut out).unwrap();
        out
    }

    #[test]
    fn incremental_pades_signature_verifies_intact_and_detects_tampering() {
        let pdf = minimal_pdf_bytes();
        let (cert_der, key_der) = test_self_signed_cert_and_key();
        let (utc, pdf_date) = now_timestamps();
        let meta = SigningMeta {
            reason: Some("Approved contract".into()),
            location: Some("Paris".into()),
            visible: Some(VisibleStamp { page: 1, x: 40.0, y: 40.0, width: 180.0, height: 48.0 }),
            utc_timestamp: utc,
            pdf_date,
        };

        let (signed, info) = sign_pdf_incremental(&pdf, &cert_der, &[], KeyAlgorithm::RsaSha256, &meta, &|digest| {
            let arr: [u8; 32] = digest.try_into().map_err(|_| String::from("bad digest"))?;
            rsa_sign_sha256_pkcs1_key(&key_der, &arr)
        })
        .unwrap();

        assert!(signed.starts_with(&pdf));
        assert_eq!(info.status, "intact");
        assert!(info.is_pades);

        let inspected = inspect_pdf_signatures(&signed).unwrap();
        assert_eq!(inspected.len(), 1);
        assert_eq!(inspected[0].signer, "Alice Tester");
        assert_eq!(inspected[0].reason.as_deref(), Some("Approved contract"));
        assert!(inspected[0].is_pades);
        assert!(inspected[0].covers_whole_file);
        assert!(inspected[0].digest_matches);
        assert_eq!(inspected[0].status, "intact");

        let mut tampered = signed.clone();
        let pos = tampered.windows(8).position(|w| w == b"Contract").unwrap();
        tampered[pos] = b'X';
        let after_tamper = inspect_pdf_signatures(&tampered).unwrap();
        assert_eq!(after_tamper.len(), 1);
        assert!(!after_tamper[0].digest_matches);
        assert_eq!(after_tamper[0].status, "modified");
    }
}
