use std::fs;
use std::path::PathBuf;
use std::time::Instant;

#[test]
fn library_models_compile() {
  let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../library/models");
  let mut paths: Vec<PathBuf> = fs::read_dir(dir)
    .unwrap()
    .map(|entry| entry.unwrap().path())
    .filter(|path| path.extension().is_some_and(|ext| ext == "vams"))
    .collect();
  paths.sort();
  let sources: Vec<String> = paths.iter().map(|path| fs::read_to_string(path).unwrap()).collect();
  let modules: Vec<_> = sources.iter().flat_map(|source| khdl::parse(source).unwrap()).collect();
  for (path, source) in paths.iter().zip(&sources) {
    let started = Instant::now();
    let result = khdl::compile_with(source, &modules);
    let name = path.file_stem().unwrap().to_string_lossy();
    println!("{name}: {:?}", started.elapsed());
    if let Err(errors) = result {
      panic!("{name}: {errors:?}");
    }
  }
}
