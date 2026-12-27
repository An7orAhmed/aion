fn main() {
  let plist = format!("{}/Info.plist", std::env::var("CARGO_MANIFEST_DIR").unwrap());
  println!("cargo:rerun-if-changed={plist}");
  if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
    println!("cargo:rustc-link-arg-bins=-Wl,-sectcreate,__TEXT,__info_plist,{plist}");
  }
}
