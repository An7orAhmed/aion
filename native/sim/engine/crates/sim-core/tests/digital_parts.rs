use std::fs;
use std::path::PathBuf;

use serde_json::{Value, json};
use sim_core::op::{OpOptions, solve_op};
use sim_core::tran::solve_tran;
use sim_core::{Circuit, Library, Netlist, TranOptions, TranResult};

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

fn circuit(instances: Vec<Value>) -> Circuit {
  let netlist: Netlist = serde_json::from_value(json!({ "instances": instances })).unwrap();
  Circuit::build(&netlist, &library(), 300.15).unwrap()
}

fn level(net: &str, high: bool) -> Value {
  json!({ "name": format!("V_{net}"), "model": "vsource", "nodes": [net, "0"], "params": { "dc": if high { 5 } else { 0 } } })
}

fn part(model: &str, nodes: &[&str], params: Value) -> Value {
  json!({ "name": "U1", "model": model, "nodes": nodes, "params": params })
}

fn bus(prefix: &str, width: usize) -> Vec<String> {
  (0..width).map(|bit| format!("{prefix}{bit}")).collect()
}

fn op_bits(mut instances: Vec<Value>, inputs: &[(&str, bool)], outputs: &[&str]) -> Vec<bool> {
  instances.extend(inputs.iter().map(|&(net, high)| level(net, high)));
  let result = solve_op(circuit(instances), &OpOptions::default()).unwrap();
  outputs.iter().map(|net| result.nodes[*net] > 2.5).collect()
}

fn number(bits: &[bool]) -> u32 {
  bits.iter().enumerate().map(|(index, &bit)| (bit as u32) << index).sum()
}

fn word_inputs(prefix: &str, width: usize, value: u32) -> Vec<(String, bool)> {
  bus(prefix, width).into_iter().enumerate().map(|(bit, net)| (net, value >> bit & 1 == 1)).collect()
}

fn tran(instances: Vec<Value>, tstop: f64) -> TranResult {
  let options = TranOptions { tstop, ..TranOptions::default() };
  solve_tran(circuit(instances), &options).unwrap()
}

fn high_at(result: &TranResult, net: &str, time: f64) -> bool {
  let index = result.times.iter().position(|&at| at >= time).unwrap();
  result.nodes[net][index] > 2.5
}

fn pulse(net: &str, delay: &str, width: &str, period: Value) -> Value {
  json!({ "name": format!("V_{net}"), "model": "vsource", "nodes": [net, "0"],
    "params": { "wave": 2, "dc": 0, "level": 5, "rise": "5n", "fall": "5n", "width": width, "period": period, "delay": delay } })
}

#[test]
fn gate_types_match_truth_tables() {
  let tables: [fn(bool, bool) -> bool; 6] = [
    |a, b| a & b,
    |a, b| !(a & b),
    |a, b| a | b,
    |a, b| !(a | b),
    |a, b| a ^ b,
    |a, b| !(a ^ b),
  ];
  for (kind, table) in tables.iter().enumerate() {
    for a in [false, true] {
      for b in [false, true] {
        let gate = part("gate", &["a", "b", "y"], json!({ "type": kind }));
        let got = op_bits(vec![gate], &[("a", a), ("b", b)], &["y"]);
        assert_eq!(got[0], table(a, b), "type {kind} a {a} b {b}");
      }
    }
  }
}

#[test]
fn inverter_and_buffer() {
  for (kind, invert) in [(0, true), (1, false)] {
    for a in [false, true] {
      let got = op_bits(vec![part("inverter", &["a", "y"], json!({ "type": kind }))], &[("a", a)], &["y"]);
      assert_eq!(got[0], a ^ invert);
    }
  }
}

#[test]
fn mux_selects_input() {
  let data = 0b1010u32;
  for select in 0..4u32 {
    let mut nodes = bus("d", 4);
    nodes.extend(bus("s", 2));
    nodes.push("y".into());
    let nodes: Vec<&str> = nodes.iter().map(String::as_str).collect();
    let mut inputs = word_inputs("d", 4, data);
    inputs.extend(word_inputs("s", 2, select));
    let inputs: Vec<(&str, bool)> = inputs.iter().map(|(net, high)| (net.as_str(), *high)).collect();
    let got = op_bits(vec![part("mux", &nodes, json!({}))], &inputs, &["y"]);
    assert_eq!(got[0], data >> select & 1 == 1, "select {select}");
  }
}

#[test]
fn decoder_and_encoder() {
  for code in 0..4u32 {
    for enable in [false, true] {
      let mut nodes = bus("a", 2);
      nodes.push("en".into());
      nodes.extend(bus("y", 4));
      let nodes: Vec<&str> = nodes.iter().map(String::as_str).collect();
      let mut inputs = word_inputs("a", 2, code);
      inputs.push(("en".into(), enable));
      let inputs: Vec<(&str, bool)> = inputs.iter().map(|(net, high)| (net.as_str(), *high)).collect();
      let got = op_bits(vec![part("decoder", &nodes, json!({}))], &inputs, &["y0", "y1", "y2", "y3"]);
      assert_eq!(number(&got), if enable { 1 << code } else { 0 }, "code {code} en {enable}");
    }
  }
  for (data, expected, valid) in [(0b0000, 0, false), (0b0001, 0, true), (0b0110, 2, true), (0b1011, 3, true)] {
    let mut nodes = bus("d", 4);
    nodes.extend(["y0".into(), "y1".into(), "v".into()]);
    let nodes: Vec<&str> = nodes.iter().map(String::as_str).collect();
    let inputs = word_inputs("d", 4, data);
    let inputs: Vec<(&str, bool)> = inputs.iter().map(|(net, high)| (net.as_str(), *high)).collect();
    let got = op_bits(vec![part("encoder", &nodes, json!({}))], &inputs, &["y0", "y1", "v"]);
    assert_eq!(number(&got[..2]), expected, "data {data:04b}");
    assert_eq!(got[2], valid);
  }
}

#[test]
fn alu_operations() {
  let cases = [(0, 9, 8, 1, true), (0, 3, 4, 7, false), (1, 7, 3, 4, false), (1, 3, 4, 15, true), (2, 12, 10, 8, false), (3, 12, 10, 14, false), (1, 5, 5, 0, false)];
  for (op, a, b, y, carry) in cases {
    let mut nodes = bus("a", 4);
    nodes.extend(bus("b", 4));
    nodes.extend(bus("op", 2));
    nodes.extend(bus("y", 4));
    nodes.extend(["c".into(), "z".into()]);
    let nodes: Vec<&str> = nodes.iter().map(String::as_str).collect();
    let mut inputs = word_inputs("a", 4, a);
    inputs.extend(word_inputs("b", 4, b));
    inputs.extend(word_inputs("op", 2, op));
    let inputs: Vec<(&str, bool)> = inputs.iter().map(|(net, high)| (net.as_str(), *high)).collect();
    let got = op_bits(vec![part("alu", &nodes, json!({}))], &inputs, &["y0", "y1", "y2", "y3", "c", "z"]);
    assert_eq!(number(&got[..4]), y, "op {op} a {a} b {b}");
    assert_eq!(got[4], carry, "carry op {op} a {a} b {b}");
    assert_eq!(got[5], y == 0, "zero op {op} a {a} b {b}");
  }
}

#[test]
fn clock_drives_counter_and_carry() {
  let mut nodes = vec!["clk", "en", "rst"];
  nodes.extend(["q0", "q1", "q2", "q3", "co"]);
  let result = tran(
    vec![
      json!({ "name": "CLK1", "model": "clock", "nodes": ["clk"], "params": { "freq": "1Meg" } }),
      part("counter", &nodes, json!({})),
      level("en", true),
      level("rst", false),
    ],
    16.6e-6,
  );
  let count = |time: f64| (0..4).filter(|bit| high_at(&result, &format!("q{bit}"), time)).map(|bit| 1 << bit).sum::<u32>();
  assert_eq!(count(0.4e-6), 0);
  assert_eq!(count(1.2e-6), 1);
  assert_eq!(count(5.2e-6), 5);
  assert_eq!(count(15.2e-6), 15);
  assert!(high_at(&result, "co", 15.2e-6));
  assert_eq!(count(16.2e-6), 0);
}

#[test]
fn flip_flops_and_shift_register() {
  let clock = pulse("clk", "1u", "0.5u", json!("1u"));
  let toggled = tran(vec![clock.clone(), part("jkff", &["j", "k", "clk", "rst", "q", "qn"], json!({})), level("j", true), level("k", true), level("rst", false)], 4.8e-6);
  let states: Vec<bool> = [0.9e-6, 1.2e-6, 2.2e-6, 3.2e-6].iter().map(|&time| high_at(&toggled, "q", time)).collect();
  assert_eq!(states, [false, true, false, true]);
  assert!(!high_at(&toggled, "qn", 1.2e-6));

  let tff = tran(vec![clock.clone(), part("tff", &["t", "clk", "rst", "q", "qn"], json!({})), level("t", true), level("rst", false)], 3.8e-6);
  assert!(high_at(&tff, "q", 1.2e-6) && !high_at(&tff, "q", 2.2e-6));

  let dff = tran(vec![clock.clone(), part("dff", &["d", "clk", "rst", "q", "qn"], json!({})), pulse("d", "1.6u", "1u", json!(0)), level("rst", false)], 3.8e-6);
  let states: Vec<bool> = [1.2e-6, 2.2e-6, 3.2e-6].iter().map(|&time| high_at(&dff, "q", time)).collect();
  assert_eq!(states, [false, true, false]);

  let latch = tran(vec![pulse("en", "1u", "1u", json!(0)), pulse("d", "1.5u", "1u", json!(0)), part("dlatch", &["d", "en", "q", "qn"], json!({}))], 3.8e-6);
  let states: Vec<bool> = [1.2e-6, 1.8e-6, 2.3e-6, 3.5e-6].iter().map(|&time| high_at(&latch, "q", time)).collect();
  assert_eq!(states, [false, true, true, true]);

  let shift = tran(vec![clock, pulse("d", "0.6u", "1u", json!(0)), level("rst", false), part("shift_register", &["d", "clk", "rst", "q0", "q1", "q2", "q3"], json!({}))], 4.8e-6);
  let word = |time: f64| (0..4).filter(|bit| high_at(&shift, &format!("q{bit}"), time)).map(|bit| 1 << bit).sum::<u32>();
  assert_eq!([word(1.2e-6), word(2.2e-6), word(3.2e-6), word(4.2e-6)], [1, 2, 4, 8]);
}

type PackageCase<'a> = (&'a str, &'a [&'a str; 14], fn(bool, bool) -> bool);

fn package(model: &str, pins: &[&str]) -> Value {
  let nodes: Vec<&str> = pins.iter().map(|&pin| if pin == "gnd" { "0" } else { pin }).collect();
  part(model, &nodes, json!({}))
}

#[test]
fn quad_gate_packages() {
  let std = ["a1", "b1", "y1", "a2", "b2", "y2", "gnd", "y3", "a3", "b3", "y4", "a4", "b4", "vcc"];
  let cmos = ["a1", "b1", "y1", "y2", "a2", "b2", "gnd", "a3", "b3", "y3", "y4", "a4", "b4", "vcc"];
  let nor = ["y1", "a1", "b1", "y2", "a2", "b2", "gnd", "a3", "b3", "y3", "a4", "b4", "y4", "vcc"];
  let cases: [PackageCase; 5] = [
    ("ic7400", &std, |a, b| !(a & b)),
    ("ic7402", &nor, |a, b| !(a | b)),
    ("ic7486", &std, |a, b| a ^ b),
    ("ic4011", &cmos, |a, b| !(a & b)),
    ("ic4001", &cmos, |a, b| !(a | b)),
  ];
  for (model, pins, table) in cases {
    let inputs = [("a1", false), ("b1", false), ("a2", false), ("b2", true), ("a3", true), ("b3", false), ("a4", true), ("b4", true), ("vcc", true)];
    let got = op_bits(vec![package(model, pins)], &inputs, &["y1", "y2", "y3", "y4"]);
    let expected: Vec<bool> = inputs[..8].chunks(2).map(|pair| table(pair[0].1, pair[1].1)).collect();
    assert_eq!(got, expected, "{model}");
  }
}

#[test]
fn decoder_package_outputs_active_low() {
  let pins = ["a", "b", "c", "g2a", "g2b", "g1", "y7", "gnd", "y6", "y5", "y4", "y3", "y2", "y1", "y0", "vcc"];
  let outputs = ["y0", "y1", "y2", "y3", "y4", "y5", "y6", "y7"];
  for (code, enabled) in [(0u32, true), (5, true), (7, true), (3, false)] {
    let inputs = vec![("a", code & 1 == 1), ("b", code & 2 == 2), ("c", code & 4 == 4), ("g2a", false), ("g2b", false), ("g1", enabled), ("vcc", true)];
    let got = op_bits(vec![package("ic74138", &pins)], &inputs, &outputs);
    let low: Vec<usize> = got.iter().enumerate().filter(|(_, high)| !**high).map(|(index, _)| index).collect();
    assert_eq!(low, if enabled { vec![code as usize] } else { vec![] }, "code {code}");
  }
}

#[test]
fn counter_and_flip_flop_packages() {
  let pins = ["clr", "clk", "a", "b", "c", "d", "enp", "gnd", "load", "ent", "qd", "qc", "qb", "qa", "rco", "vcc"];
  let mut instances = vec![pulse("clk", "1u", "0.5u", json!("1u")), package("ic74161", &pins)];
  for (net, high) in [("clr", true), ("a", false), ("b", false), ("c", false), ("d", false), ("enp", true), ("load", true), ("ent", true), ("vcc", true)] {
    instances.push(level(net, high));
  }
  let counted = tran(instances, 3.8e-6);
  let word = |time: f64| ["qa", "qb", "qc", "qd"].iter().enumerate().filter(|(_, net)| high_at(&counted, net, time)).map(|(bit, _)| 1 << bit).sum::<u32>();
  assert_eq!([word(0.9e-6), word(1.2e-6), word(3.2e-6)], [0, 1, 3]);

  let pins = ["clr1", "d1", "clk", "pre1", "q1", "qn1", "gnd", "qn2", "q2", "pre2", "clk2", "d2", "clr2", "vcc"];
  let mut instances = vec![pulse("clk", "1u", "0.5u", json!("1u")), package("ic7474", &pins)];
  for (net, high) in [("clr1", true), ("d1", true), ("pre1", true), ("pre2", false), ("clk2", false), ("d2", false), ("clr2", true), ("vcc", true)] {
    instances.push(level(net, high));
  }
  let flipped = tran(instances, 1.8e-6);
  assert!(!high_at(&flipped, "q1", 0.9e-6) && high_at(&flipped, "q1", 1.2e-6) && !high_at(&flipped, "qn1", 1.2e-6));
  assert!(high_at(&flipped, "q2", 0.5e-6));
}
