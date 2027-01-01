use std::fs;
use std::path::PathBuf;

use sim_core::op::{OpOptions, solve_op};
use sim_core::tran::solve_tran;
use sim_core::{Circuit, Library, Netlist, TranOptions, TranResult};

const INVERTER: &str = "module inv(a, y); input a; output y; assign #5n y = ~a; endmodule";
const COUNTER: &str = "module count(clk, q);
  input clk;
  output reg [3:0] q = 0;
  always @(posedge clk) q <= q + 1;
endmodule";
const OSCILLATOR: &str = "module osc(clk);
  parameter real period = 100n;
  output reg clk;
  initial begin
    clk = 0;
    forever #(period / 2) clk = ~clk;
  end
endmodule";
const BUFFER: &str = "module tribuf(en, a, y); input en, a; output y; assign y = en ? a : 1'bz; endmodule";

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

fn circuit(models: &[&str], instances: &str) -> Circuit {
  let netlist: Netlist = serde_json::from_value(serde_json::json!({
    "models": models,
    "instances": serde_json::from_str::<serde_json::Value>(instances).unwrap(),
  }))
  .unwrap();
  Circuit::build(&netlist, &library(), 300.15).unwrap()
}

fn tran(models: &[&str], instances: &str, tstop: f64) -> TranResult {
  let options = TranOptions {
    tstop,
    ..TranOptions::default()
  };
  solve_tran(circuit(models, instances), &options).unwrap()
}

fn value_at(result: &TranResult, node: &str, time: f64) -> f64 {
  let index = result.times.iter().position(|&at| at >= time).unwrap();
  result.nodes[node][index]
}

fn crossings(result: &TranResult, node: &str, level: f64) -> Vec<f64> {
  let values = &result.nodes[node];
  (1..values.len())
    .filter(|&index| (values[index - 1] - level) * (values[index] - level) < 0.0)
    .map(|index| {
      let (t0, t1) = (result.times[index - 1], result.times[index]);
      let (v0, v1) = (values[index - 1], values[index]);
      t0 + (t1 - t0) * (level - v0) / (v1 - v0)
    })
    .collect()
}

#[test]
fn inverter_operating_point_drives_load() {
  for (input, expected) in [(0.0, 5.0 * 10e3 / (10e3 + 50.0)), (5.0, 0.0)] {
    let instances = format!(
      r#"[{{"name":"V1","model":"vsource","nodes":["a","0"],"params":{{"dc":{input}}}}},
        {{"name":"U1","model":"inv","nodes":["a","y"]}},
        {{"name":"R1","model":"resistor","nodes":["y","0"],"params":{{"r":"10k"}}}}]"#
    );
    let result = solve_op(circuit(&[INVERTER], &instances), &OpOptions::default()).unwrap();
    assert!((result.nodes["y"] - expected).abs() < 1e-6, "{input}: {}", result.nodes["y"]);
  }
}

#[test]
fn inverter_switches_after_delay_and_ramp() {
  let instances = r#"[
    {"name":"V1","model":"vsource","nodes":["a","0"],"params":{"wave":2,"dc":0,"level":5,"rise":"1n","fall":"1n","width":"2u","period":0,"delay":"1u"}},
    {"name":"U1","model":"inv","nodes":["a","y"]},
    {"name":"R1","model":"resistor","nodes":["y","0"],"params":{"r":"10k"}}]"#;
  let result = tran(&[INVERTER], instances, 4e-6);
  assert!(value_at(&result, "y", 0.5e-6) > 4.9);
  assert!(value_at(&result, "y", 2e-6) < 0.1);
  assert!(value_at(&result, "y", 3.9e-6) > 4.9);
  let edges: Vec<f64> = crossings(&result, "y", 2.5).into_iter().filter(|&time| time > 0.1e-6).collect();
  assert_eq!(edges.len(), 2);
  let expected = 1e-6 + 0.7e-9 + 5e-9 + 3e-9;
  assert!((edges[0] - expected).abs() < 1e-9, "{}", edges[0]);
}

#[test]
fn counter_counts_analog_clock_edges() {
  let instances = r#"[
    {"name":"V1","model":"vsource","nodes":["clk","0"],"params":{"wave":2,"dc":0,"level":5,"rise":"10n","fall":"10n","width":"0.5u","period":"1u","delay":"0.2u"}},
    {"name":"U1","model":"count","nodes":["clk","q0","q1","q2","q3"]},
    {"name":"R0","model":"resistor","nodes":["q0","0"],"params":{"r":"10k"}},
    {"name":"R1","model":"resistor","nodes":["q1","0"],"params":{"r":"10k"}},
    {"name":"R2","model":"resistor","nodes":["q2","0"],"params":{"r":"10k"}},
    {"name":"R3","model":"resistor","nodes":["q3","0"],"params":{"r":"10k"}}]"#;
  let result = tran(&[COUNTER], instances, 5.5e-6);
  let count = |time: f64| {
    (0..4)
      .filter(|bit| value_at(&result, &format!("q{bit}"), time) > 2.5)
      .map(|bit| 1 << bit)
      .sum::<u32>()
  };
  assert_eq!(count(0.1e-6), 0);
  assert_eq!(count(0.5e-6), 1);
  assert_eq!(count(5.4e-6), 6);
}

#[test]
fn digital_clock_through_rc_back_into_logic() {
  let instances = r#"[
    {"name":"U1","model":"osc","nodes":["clk"]},
    {"name":"R1","model":"resistor","nodes":["clk","slow"],"params":{"r":"1k"}},
    {"name":"C1","model":"capacitor","nodes":["slow","0"],"params":{"c":"10p"}},
    {"name":"U2","model":"inv","nodes":["slow","y"]},
    {"name":"R2","model":"resistor","nodes":["y","0"],"params":{"r":"10k"}}]"#;
  let result = tran(&[OSCILLATOR, INVERTER], instances, 1e-6);
  let clock = crossings(&result, "clk", 2.5);
  assert_eq!(clock.len(), 19);
  assert!((clock[0] - 50e-9 - 3e-9).abs() < 1e-9, "{}", clock[0]);
  let edges: Vec<f64> = crossings(&result, "y", 2.5).into_iter().filter(|&time| time > 0.02e-6).collect();
  assert_eq!(edges.len(), 19);
  for (late, early) in edges.iter().zip(&clock) {
    let lag = late - early;
    assert!(lag > 10e-9 && lag < 30e-9, "{lag}");
  }
}

#[test]
fn tristate_output_releases_to_pull_down() {
  let instances = r#"[
    {"name":"VE","model":"vsource","nodes":["en","0"],"params":{"wave":2,"dc":0,"level":5,"rise":"1n","fall":"1n","width":"1u","period":0,"delay":"1u"}},
    {"name":"VA","model":"vsource","nodes":["a","0"],"params":{"dc":5}},
    {"name":"U1","model":"tribuf","nodes":["en","a","y"]},
    {"name":"R1","model":"resistor","nodes":["y","0"],"params":{"r":"10k"}}]"#;
  let result = tran(&[BUFFER], instances, 3e-6);
  assert!(value_at(&result, "y", 0.5e-6).abs() < 1e-6);
  assert!(value_at(&result, "y", 1.5e-6) > 4.9);
  assert!(value_at(&result, "y", 2.5e-6).abs() < 1e-6);
}

#[test]
fn family_sets_output_level() {
  let instances = r#"[{"name":"V1","model":"vsource","nodes":["a","0"],"params":{"dc":0}},
    {"name":"U1","model":"inv","nodes":["a","y"],"params":{"family":2}}]"#;
  let result = solve_op(circuit(&[INVERTER], instances), &OpOptions::default()).unwrap();
  assert!((result.nodes["y"] - 3.3).abs() < 1e-6, "{}", result.nodes["y"]);
}
