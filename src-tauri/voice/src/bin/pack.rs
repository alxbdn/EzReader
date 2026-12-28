use ezreader_voice::language::Language;
use ezreader_voice::pack::{tokenizer_file, voice_file, weights_file};
use ezreader_voice::Result;
use half::{bf16, f16};
use ptts::loader::{is_unused_by_tts_model, remap_key, SPEAKER_PROJ_WEIGHT};
use std::collections::{BTreeMap, HashMap};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use xn::quantized::{gguf_file, GgmlDType, QStorage, QTensor};
use xn::{safetensors, CpuDevice, Tensor, TypedTensor, CPU};

const EIGHT_BIT_WEIGHTS: [&str; 4] =
    ["linear1.weight", "linear2.weight", "self_attn.in_proj.weight", "self_attn.out_proj.weight"];
const QUANTIZER_OUTPUT: &str = "mimi.quantizer.output_proj";
const SMALL_TEXT_TABLE: (&str, &str) = ("flow_lm.conditioner.proj.weight", "flow_lm.conditioner.output_proj.weight");
const VOICE_START: &str = "flow_lm.bos_before_voice";

fn main() {
    let folders: Vec<PathBuf> = std::env::args_os().skip(1).map(PathBuf::from).collect();
    let outcome = match folders.as_slice() {
        [originals, recorded, pack] => write_pack(originals, recorded, pack),
        _ => Err("usage: ezreader-voice-pack <originals folder> <recorded voices folder> <pack folder>".into()),
    };
    if let Err(error) = outcome {
        eprintln!("{error}");
        std::process::exit(1);
    }
}

fn write_pack(originals: &Path, recorded: &Path, pack: &Path) -> Result<()> {
    std::fs::create_dir_all(pack)?;
    for language in Language::ALL {
        let weights = read_weights(&originals.join(format!("{}.safetensors", language.code())))?;
        std::fs::write(pack.join(weights_file(language)), serialize(&weights)?)?;
        std::fs::copy(originals.join(tokenizer_file(language)), pack.join(tokenizer_file(language)))?;
        for voice in language.voices() {
            let name = voice_file(language, voice);
            let ready = recorded.join(&name);
            if ready.is_file() {
                std::fs::copy(ready, pack.join(name))?;
            } else {
                write_voice(&originals.join(format!("{name}.safetensors")), &pack.join(name))?;
            }
        }
    }
    Ok(())
}

fn is_needed(name: &str) -> bool {
    let unused = is_unused_by_tts_model(name) && !name.starts_with(QUANTIZER_OUTPUT);
    !unused && name != SPEAKER_PROJ_WEIGHT && name != VOICE_START
}

fn read_weights(path: &Path) -> Result<BTreeMap<String, QTensor>> {
    let mut weights = BTreeMap::new();
    for (name, tensor) in safetensors::load_from_file(path, &CPU)? {
        let Some(name) = remap_key(&name).filter(|name| is_needed(name)) else { continue };
        let name = if name == SMALL_TEXT_TABLE.0 { SMALL_TEXT_TABLE.1.to_string() } else { name };
        if matches!(tensor, TypedTensor::I64(_) | TypedTensor::U8(_)) {
            continue;
        }
        let values = to_f32(&tensor)?;
        let shape = tensor.shape().clone();
        let eight_bit = name.starts_with("flow_lm.transformer.layers.")
            && EIGHT_BIT_WEIGHTS.iter().any(|suffix| name.ends_with(suffix));
        let stored = if eight_bit {
            QTensor::quantize_f32(&values, &shape, GgmlDType::Q8_0)?
        } else {
            let short: Vec<bf16> = values.iter().map(|&value| bf16::from_f32(value)).collect();
            QTensor::new(QStorage::Cpu(Box::new(short)), shape)?
        };
        weights.insert(name, stored);
    }
    Ok(weights)
}

fn to_f32(tensor: &TypedTensor<CpuDevice>) -> Result<Vec<f32>> {
    Ok(match tensor {
        TypedTensor::F32(t) => t.to_vec()?,
        TypedTensor::F16(t) => t.to_vec()?.into_iter().map(f16::to_f32).collect(),
        TypedTensor::BF16(t) => t.to_vec()?.into_iter().map(bf16::to_f32).collect(),
        TypedTensor::I64(_) | TypedTensor::U8(_) => return Err("not a weight".into()),
    })
}

fn serialize(weights: &BTreeMap<String, QTensor>) -> Result<Vec<u8>> {
    let ordered: Vec<(&str, &QTensor)> = weights.iter().map(|(name, weight)| (name.as_str(), weight)).collect();
    let mut file = Cursor::new(Vec::new());
    gguf_file::write(&mut file, &[], &ordered)?;
    Ok(file.into_inner())
}

fn write_voice(original: &Path, target: &Path) -> Result<()> {
    let mut tensors: HashMap<String, TypedTensor<CpuDevice>> = HashMap::new();
    let state = safetensors::load_from_file(original, &CPU)?;
    for (name, tensor) in &state {
        let Some(module) = name.strip_suffix("/cache") else { continue };
        let layer = module
            .strip_prefix("transformer.layers.")
            .and_then(|rest| rest.strip_suffix(".self_attn"))
            .ok_or_else(|| format!("unexpected voice part {name}"))?;
        let Some(TypedTensor::I64(offset)) = state.get(&format!("{module}/offset")) else {
            return Err(format!("{name} has no offset").into());
        };
        let used = *offset.to_vec()?.first().ok_or("empty offset")? as usize;
        let [2, 1, frames, heads, width] = *tensor.shape().dims() else {
            return Err(format!("unexpected shape of {name}").into());
        };
        let values = to_f32(tensor)?;
        let plane = frames * heads * width;
        for (part, start) in [("k", 0), ("v", plane)] {
            let kept: Vec<f16> =
                values[start..start + used * heads * width].iter().map(|&value| f16::from_f32(value)).collect();
            if kept.iter().any(|value| !value.is_finite()) {
                return Err(format!("{name} does not fit in 16 bits").into());
            }
            let kept = Tensor::from_vec(kept, (1, used, heads, width), &CPU)?;
            tensors.insert(format!("{layer}.{part}"), TypedTensor::F16(kept));
        }
    }
    safetensors::save(&tensors, target)?;
    Ok(())
}
