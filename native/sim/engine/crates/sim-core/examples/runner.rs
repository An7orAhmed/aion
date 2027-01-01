use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::time::Instant;

use serde_json::Value;
use sim_core::tran::Transient;
use sim_core::{Circuit, Library, Netlist, TranOptions};

fn library() -> Library {
  let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../library/models");
  let sources: Vec<String> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).filter(|p| p.extension().is_some_and(|x| x == "vams")).map(|p| fs::read_to_string(p).unwrap()).collect();
  Library::from_sources(sources.iter().map(String::as_str)).unwrap()
}

fn write_ppm(path: &str, width: usize, height: usize, pixels: &[u32]) {
  let mut file = fs::File::create(path).unwrap();
  write!(file, "P6\n{width} {height}\n255\n").unwrap();
  let bytes: Vec<u8> = pixels.iter().flat_map(|p| [(*p & 0xFF) as u8, (*p >> 8 & 0xFF) as u8, (*p >> 16 & 0xFF) as u8]).collect();
  file.write_all(&bytes).unwrap();
}

fn main() {
  let args: Vec<String> = std::env::args().collect();
  let doc: Value = serde_json::from_str(&fs::read_to_string(&args[1]).unwrap()).unwrap();
  let tstop: f64 = args[2].parse().unwrap();
  let netlist: Netlist = serde_json::from_value(doc["netlist"].clone()).unwrap();
  let circuit = Circuit::build(&netlist, &library(), 300.15).unwrap();
  let options = TranOptions { tstop, ..TranOptions::default() };
  let mut run = Transient::new(circuit, &options).unwrap();
  let probes: Vec<(String, usize)> = args[3..].iter().filter_map(|net| run.circuit().names.iter().position(|n| n == net).map(|i| (net.clone(), i))).collect();
  let start = Instant::now();
  let mut steps = 0u64;
  let mut next_report = 0.0;
  let mut frame = 0;
  while run.time() < tstop {
    run.step().unwrap();
    steps += 1;
    for (_, screen) in run.take_screens() {
      if run.time() > next_report - 0.25 {
        write_ppm(&format!("/tmp/kitsim-sine/screen{frame}.ppm"), screen.width, screen.height, &screen.pixels);
      }
    }
    for (_, bytes) in run.take_serial() {
      print!("{}", String::from_utf8_lossy(&bytes));
    }
    if run.time() >= next_report {
      let values: Vec<String> = probes.iter().map(|(name, index)| format!("{name}={:.3}", run.solution()[*index])).collect();
      eprintln!("t={:.3} steps={} wall={:.2?} {}", run.time(), steps, start.elapsed(), values.join(" "));
      next_report += 0.5;
      frame += 1;
    }
  }
  for warning in run.warnings() {
    eprintln!("warning {:?}", warning);
  }
  eprintln!("done steps={} wall={:.2?}", steps, start.elapsed());
}
