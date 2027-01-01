use std::fs;
use std::path::PathBuf;

use serde_json::{Value, json};
use sim_core::tran::Transient;
use sim_core::{Circuit, Library, Netlist, TranOptions};

fn library() -> Library {
  let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../library/models");
  let sources: Vec<String> = fs::read_dir(dir)
    .unwrap()
    .map(|entry| entry.unwrap().path())
    .filter(|path| path.extension().is_some_and(|ext| ext == "vams"))
    .map(|path| fs::read_to_string(path).unwrap())
    .collect();
  Library::from_sources(sources.iter().map(String::as_str)).unwrap()
}

fn firmware(name: &str) -> String {
  fs::read_to_string(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../mcu-arm/tests/firmware").join(name)).unwrap()
}

fn ports() -> Vec<String> {
  let mut names: Vec<String> = (0..16).map(|i| format!("pa{i}")).chain((0..16).map(|i| format!("pb{i}"))).collect();
  names.extend(["pc13", "pc14", "pc15", "vdd", "vss"].map(String::from));
  names
}

fn chip(model: &str, hex: &str, wiring: &[(&str, &str)]) -> Value {
  let supply = [("vdd", "vcc"), ("vss", "0")];
  let nodes: Vec<String> = ports()
    .iter()
    .map(|pin| wiring.iter().chain(supply.iter()).find(|(name, _)| name == pin).map_or(format!("U1_{pin}"), |(_, net)| net.to_string()))
    .collect();
  json!({ "name": "U1", "model": model, "nodes": nodes, "firmware": hex })
}

fn session(instances: Vec<Value>, tstop: f64) -> Transient {
  let supply = json!({ "name": "PWR", "model": "power", "nodes": ["vcc"], "params": { "v": 3.3 } });
  let instances: Vec<Value> = instances.into_iter().chain([supply]).collect();
  let netlist: Netlist = serde_json::from_value(json!({ "instances": instances })).unwrap();
  let circuit = Circuit::build(&netlist, &library(), 300.15).unwrap();
  let options = TranOptions { tstop, tmax: 1e-3, ..TranOptions::default() };
  Transient::new(circuit, &options).unwrap()
}

fn node(run: &Transient, net: &str) -> f64 {
  let index = run.circuit().names.iter().position(|name| name == net).unwrap();
  run.solution()[index]
}

fn serial_text(run: &mut Transient) -> String {
  run.take_serial().into_iter().map(|(_, bytes)| String::from_utf8(bytes).unwrap()).collect()
}

fn run_until(run: &mut Transient, until: f64) {
  while run.time() < until {
    run.step().unwrap();
  }
}

fn high_share(run: &mut Transient, net: &str, until: f64) -> f64 {
  let start = run.time();
  let mut high = 0.0;
  while run.time() < until {
    let before = run.time();
    let level = node(run, net) > 1.65;
    run.step().unwrap();
    if level {
      high += run.time() - before;
    }
  }
  high / (run.time() - start)
}

fn edges(run: &mut Transient, net: &str, until: f64) -> Vec<f64> {
  let mut found = Vec::new();
  let mut last = node(run, net) > 1.65;
  while run.time() < until {
    run.step().unwrap();
    let level = node(run, net) > 1.65;
    if level != last {
      found.push(run.time());
    }
    last = level;
  }
  found
}

#[test]
fn stm32f103_pot_dimmer() {
  let instances = vec![
    chip("stm32f103", &firmware("dimmer_f103.hex"), &[("pa0", "pot"), ("pa8", "pwm"), ("pc13", "led")]),
    json!({ "name": "V1", "model": "vsource", "nodes": ["pot", "0"], "params": { "dc": 1.65 } }),
  ];
  let mut run = session(instances, 2.0);
  run_until(&mut run, 0.05);
  let share = high_share(&mut run, "pwm", 0.08);
  assert!((share - 0.5).abs() < 0.05, "{share}");
  let toggles = edges(&mut run, "led", 0.5);
  assert!((3..=6).contains(&toggles.len()), "{toggles:?}");
  let text = serial_text(&mut run);
  assert!(text.starts_with("STM32 dimmer\r\n"), "{text}");
  assert!(text.contains("Level 51"), "{text}");
}

#[test]
fn stm32f401_blink_speed() {
  let instances = vec![
    chip("stm32f401", &firmware("blink_f401.hex"), &[("pa0", "button"), ("pb12", "other"), ("pc13", "led")]),
    json!({ "name": "R1", "model": "resistor", "nodes": ["button", "0"], "params": { "r": 1e9 } }),
  ];
  let mut run = session(instances, 2.0);
  let slow = edges(&mut run, "led", 1.0);
  assert!(slow.len() >= 3, "{slow:?}");
  assert!((slow[2] - slow[1] - 0.25).abs() < 0.01, "{slow:?}");
  assert_ne!(node(&run, "other") > 1.65, node(&run, "led") > 1.65);
  run.set_param("R1", "r", 10.0).unwrap();
  let start = run.time();
  let fast = edges(&mut run, "led", start + 0.9);
  assert!(fast.len() >= 6, "{fast:?}");
  let last = fast.len() - 1;
  assert!((fast[last] - fast[last - 1] - 0.06).abs() < 0.005, "{fast:?}");
}
