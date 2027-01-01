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
  fs::read_to_string(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../mcu-pic/tests/firmware").join(name)).unwrap()
}

fn chip(model: &str, ports: &[&str], hex: &str, wiring: &[(&str, &str)]) -> Value {
  let supply = [("vdd", "vcc"), ("vss", "0"), ("mclr", "vcc")];
  let nodes: Vec<String> = ports
    .iter()
    .map(|pin| wiring.iter().chain(supply.iter()).find(|(name, _)| name == pin).map_or(format!("U1_{pin}"), |(_, net)| net.to_string()))
    .collect();
  json!({ "name": "U1", "model": model, "nodes": nodes, "firmware": hex })
}

fn session(instances: Vec<Value>, tstop: f64) -> Transient {
  let supply = json!({ "name": "PWR", "model": "power", "nodes": ["vcc"], "params": { "v": 5 } });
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

fn high_share(run: &mut Transient, net: &str, until: f64) -> f64 {
  let start = run.time();
  let mut high = 0.0;
  while run.time() < until {
    let before = run.time();
    let level = node(run, net) > 2.5;
    run.step().unwrap();
    if level {
      high += run.time() - before;
    }
  }
  high / (run.time() - start)
}

const PIC16_PORTS: [&str; 38] = [
  "ra0", "ra1", "ra2", "ra3", "ra4", "ra5", "rb0", "rb1", "rb2", "rb3", "rb4", "rb5", "rb6", "rb7", "rc0", "rc1", "rc2", "rc3", "rc4", "rc5", "rc6", "rc7", "rd0", "rd1", "rd2", "rd3", "rd4",
  "rd5", "rd6", "rd7", "re0", "re1", "re2", "mclr", "vdd", "vss", "osc1", "osc2",
];
const PIC12_PORTS: [&str; 8] = ["gp0", "gp1", "gp2", "gp3", "gp4", "gp5", "vdd", "vss"];

#[test]
fn pic16_serial_blink_and_pwm() {
  let instances = vec![
    chip("pic16f877a", &PIC16_PORTS, &firmware("pic16f877a_demo.hex"), &[("ra0", "pot"), ("rb0", "led"), ("rc2", "pwm")]),
    json!({ "name": "V1", "model": "vsource", "nodes": ["pot", "0"], "params": { "dc": 2.5 } }),
  ];
  let mut run = session(instances, 3.0);
  while run.time() < 0.03 {
    run.step().unwrap();
  }
  let share = high_share(&mut run, "pwm", 0.06);
  assert!((share - 0.51).abs() < 0.03, "{share}");
  assert!(serial_text(&mut run).starts_with("PIC ready\r\n"));
  let mut edges = Vec::new();
  let mut last = node(&run, "led") > 2.5;
  while run.time() < 2.5 {
    run.step().unwrap();
    let level = node(&run, "led") > 2.5;
    if level != last {
      edges.push(run.time());
    }
    last = level;
  }
  assert!(edges.len() >= 2, "{edges:?}");
  assert!((edges[1] - edges[0] - 0.996).abs() < 0.03, "{edges:?}");
  assert!(serial_text(&mut run).contains("A0=51"));
  run.serial_input("U1", b"z").unwrap();
  let until = run.time() + 0.01;
  while run.time() < until {
    run.step().unwrap();
  }
  assert_eq!(serial_text(&mut run), "z");
}

#[test]
fn pic12_timer_and_adc() {
  let instances = vec![
    chip("pic12f675", &PIC12_PORTS, &firmware("pic12f675_demo.hex"), &[("gp0", "pot"), ("gp1", "level"), ("gp2", "blink")]),
    json!({ "name": "V1", "model": "vsource", "nodes": ["pot", "0"], "params": { "dc": 0.0 } }),
  ];
  let mut run = session(instances, 1.0);
  let share = high_share(&mut run, "blink", 0.5);
  assert!((share - 0.5).abs() < 0.1, "{share}");
  assert!(node(&run, "level") < 0.5);
  run.set_param("V1", "dc", 3.5).unwrap();
  while run.time() < 0.55 {
    run.step().unwrap();
  }
  assert!(node(&run, "level") > 4.5);
}

const DSPIC_PORTS: [&str; 36] = [
  "ra11", "rb0", "rb1", "rb2", "rb3", "rb4", "rb5", "rb6", "rb7", "rb8", "rb9", "rb10", "rb11", "rb12", "rc13", "rc14", "rc15", "rd0", "rd1", "rd2", "rd3", "rd8", "rd9", "rf0", "rf1", "rf2",
  "rf3", "rf4", "rf5", "rf6", "mclr", "vdd", "vss", "osc1", "avdd", "avss",
];

const DSPIC_2010_PORTS: [&str; 26] = [
  "rb0", "rb1", "rb2", "rb3", "rb4", "rb5", "rc13", "rc14", "rc15", "rd0", "rd1", "re0", "re1", "re2", "re3", "re4", "re5", "re8", "rf2", "rf3", "mclr", "vdd", "vss", "osc1", "avdd", "avss",
];

#[test]
fn dspic_serial_blink_and_pwm() {
  dspic_demo("dspic30f4013", &DSPIC_PORTS, "AN0=2048");
}

#[test]
fn dspic_2010_serial_blink_and_pwm() {
  dspic_demo("dspic30f2010", &DSPIC_2010_PORTS, "AN0=512");
}

fn dspic_demo(model: &str, ports: &[&str], reading: &str) {
  let wiring = [("rb0", "pot"), ("rd0", "pwm"), ("rd1", "led"), ("avdd", "vcc"), ("avss", "0")];
  let instances = vec![
    chip(model, ports, &firmware(&format!("{model}_demo.hex")), &wiring),
    json!({ "name": "V1", "model": "vsource", "nodes": ["pot", "0"], "params": { "dc": 2.5 } }),
  ];
  let mut run = session(instances, 3.0);
  while run.time() < 0.05 {
    run.step().unwrap();
  }
  let share = high_share(&mut run, "pwm", 0.08);
  assert!((share - 0.5).abs() < 0.03, "{share}");
  assert!(serial_text(&mut run).starts_with("dsPIC ready\r\n-8012\r\n"));
  let mut edges = Vec::new();
  let mut last = node(&run, "led") > 2.5;
  while run.time() < 1.6 {
    run.step().unwrap();
    let level = node(&run, "led") > 2.5;
    if level != last {
      edges.push(run.time());
    }
    last = level;
  }
  assert!(edges.len() >= 2, "{edges:?}");
  assert!((edges[1] - edges[0] - 0.5).abs() < 0.02, "{edges:?}");
  assert!(serial_text(&mut run).contains(reading));
  run.serial_input("U1", b"a").unwrap();
  let until = run.time() + 0.01;
  while run.time() < until {
    run.step().unwrap();
  }
  assert_eq!(serial_text(&mut run), "b");
}
