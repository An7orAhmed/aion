use std::fs;
use std::path::PathBuf;

fn main() {
  let models = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
    .join("../../../library/models")
    .canonicalize()
    .unwrap();
  println!("cargo:rerun-if-changed={}", models.display());
  let mut files: Vec<PathBuf> = fs::read_dir(&models)
    .unwrap()
    .map(|entry| entry.unwrap().path())
    .filter(|path| path.extension().is_some_and(|ext| ext == "vams"))
    .collect();
  files.sort();
  let entries: String = files
    .iter()
    .map(|path| {
      println!("cargo:rerun-if-changed={}", path.display());
      let name = path.file_name().unwrap().to_string_lossy();
      format!(
        "  ({name:?}, include_str!({:?})),\n",
        path.display().to_string()
      )
    })
    .collect();
  let out = PathBuf::from(std::env::var("OUT_DIR").unwrap()).join("library.rs");
  fs::write(
    out,
    format!("pub const SOURCES: &[(&str, &str)] = &[\n{entries}];\n"),
  )
  .unwrap();
}
