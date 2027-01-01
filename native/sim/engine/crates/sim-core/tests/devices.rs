use std::fs;
use std::path::PathBuf;

use sim_core::op::{OpOptions, solve_op};
use sim_core::{Circuit, Library, Netlist, OpResult};

fn library() -> Library {
  let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../library/models");
  let sources: Vec<String> = fs::read_dir(dir)
    .unwrap()
    .map(|entry| entry.unwrap().path())
    .filter(|path| path.extension().is_some_and(|ext| ext == "vams"))
    .map(|path| fs::read_to_string(path).unwrap())
    .collect();
  Library::from_sources(sources.iter().map(String::as_str)).unwrap_or_else(|(index, errors)| panic!("{index}: {errors:?}"))
}

fn run(instances: &str) -> OpResult {
  let netlist: Netlist = serde_json::from_str(&format!(r#"{{"instances":[{instances}]}}"#)).unwrap();
  let circuit = Circuit::build(&netlist, &library(), 300.15).unwrap();
  solve_op(circuit, &OpOptions::default()).unwrap()
}

fn near(got: f64, want: f64, tolerance: f64) {
  assert!((got - want).abs() <= tolerance, "got {got}, want {want}");
}

#[test]
fn zener_clamps_at_breakdown() {
  let result = run(
    r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":12}},
      {"name":"R1","model":"resistor","nodes":["in","out"],"params":{"r":"1k"}},
      {"name":"D1","model":"diode","nodes":["0","out"],"params":{"bv":5.1}}"#,
  );
  near(result.nodes["out"], 5.1 + 0.02587 * (6.9f64).ln(), 0.01);
}

#[test]
fn diode_without_breakdown_blocks_high_reverse_voltage() {
  let result = run(
    r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":200}},
      {"name":"R1","model":"resistor","nodes":["in","out"],"params":{"r":"1k"}},
      {"name":"D1","model":"diode","nodes":["0","out"]}"#,
  );
  near(result.nodes["out"], 200.0, 1e-3);
}

#[test]
fn led_reaches_forward_voltage_and_glows() {
  let result = run(
    r#"{"name":"V1","model":"vsource","nodes":["in","0"],"params":{"dc":5}},
      {"name":"R1","model":"resistor","nodes":["in","a"],"params":{"r":"160"}},
      {"name":"D1","model":"led","nodes":["a","0"],"params":{"vf":1.8}}"#,
  );
  near(result.nodes["a"], 1.8, 0.01);
  near(result.outputs["D1"]["glow"], 1.0, 0.02);
}

#[test]
fn npn_common_emitter_has_beta_gain() {
  let result = run(
    r#"{"name":"V1","model":"vsource","nodes":["vcc","0"],"params":{"dc":10}},
      {"name":"RB","model":"resistor","nodes":["vcc","b"],"params":{"r":"1Meg"}},
      {"name":"RC","model":"resistor","nodes":["vcc","c"],"params":{"r":"1k"}},
      {"name":"Q1","model":"bjt","nodes":["c","b","0"],"params":{"bf":100}}"#,
  );
  let base = (10.0 - result.nodes["b"]) / 1e6;
  let collector = (10.0 - result.nodes["c"]) / 1e3;
  near(collector / base, 100.0, 0.5);
  near(result.nodes["b"], 0.773, 0.01);
}

#[test]
fn pnp_mirrors_npn() {
  let result = run(
    r#"{"name":"V1","model":"vsource","nodes":["vcc","0"],"params":{"dc":10}},
      {"name":"RB","model":"resistor","nodes":["b","0"],"params":{"r":"1Meg"}},
      {"name":"RC","model":"resistor","nodes":["c","0"],"params":{"r":"1k"}},
      {"name":"Q1","model":"bjt","nodes":["c","b","vcc"],"params":{"type":1,"bf":100}}"#,
  );
  let base = result.nodes["b"] / 1e6;
  let collector = result.nodes["c"] / 1e3;
  near(collector / base, 100.0, 0.5);
}

#[test]
fn nmos_saturation_current() {
  let result = run(
    r#"{"name":"V1","model":"vsource","nodes":["vdd","0"],"params":{"dc":10}},
      {"name":"V2","model":"vsource","nodes":["g","0"],"params":{"dc":3}},
      {"name":"RD","model":"resistor","nodes":["vdd","d"],"params":{"r":"10k"}},
      {"name":"M1","model":"mosfet","nodes":["d","g","0","0"]}"#,
  );
  near(result.nodes["d"], 6.0, 1e-3);
}

#[test]
fn nmos_triode_region() {
  let result = run(
    r#"{"name":"V1","model":"vsource","nodes":["vdd","0"],"params":{"dc":10}},
      {"name":"V2","model":"vsource","nodes":["g","0"],"params":{"dc":5}},
      {"name":"RD","model":"resistor","nodes":["vdd","d"],"params":{"r":"10k"}},
      {"name":"M1","model":"mosfet","nodes":["d","g","0","0"]}"#,
  );
  let vds = result.nodes["d"];
  let current = 2e-4 * vds * (4.0 - vds / 2.0);
  near((10.0 - vds) / 1e4, current, 1e-7);
  assert!(vds < 4.0);
}

#[test]
fn pmos_saturation_current() {
  let result = run(
    r#"{"name":"V1","model":"vsource","nodes":["vdd","0"],"params":{"dc":10}},
      {"name":"V2","model":"vsource","nodes":["g","0"],"params":{"dc":7}},
      {"name":"RD","model":"resistor","nodes":["d","0"],"params":{"r":"10k"}},
      {"name":"M1","model":"mosfet","nodes":["d","g","vdd","vdd"],"params":{"type":1,"vto":-1}}"#,
  );
  near(result.nodes["d"], 4.0, 1e-3);
}

#[test]
fn jfet_idss_with_gate_shorted() {
  let result = run(
    r#"{"name":"V1","model":"vsource","nodes":["vdd","0"],"params":{"dc":10}},
      {"name":"RD","model":"resistor","nodes":["vdd","d"],"params":{"r":"1k"}},
      {"name":"J1","model":"jfet","nodes":["d","0","0"]}"#,
  );
  near(result.nodes["d"], 9.6, 1e-3);
}

#[test]
fn nmos_converges_across_bias_sweep() {
  for gate in [0.5, 1.5, 3.0, 5.0, 8.0, 15.0] {
    for drain in ["100", "10k", "1Meg"] {
      let result = run(&format!(
        r#"{{"name":"V1","model":"vsource","nodes":["vdd","0"],"params":{{"dc":10}}}},
        {{"name":"V2","model":"vsource","nodes":["g","0"],"params":{{"dc":{gate}}}}},
        {{"name":"RD","model":"resistor","nodes":["vdd","d"],"params":{{"r":"{drain}"}}}},
        {{"name":"M1","model":"mosfet","nodes":["d","g","0","0"],"params":{{"lambda":0.02,"gamma":0.4}}}}"#
      ));
      let vds = result.nodes["d"];
      assert!((0.0..=10.0).contains(&vds), "gate {gate} drain {drain}: {vds}");
    }
  }
}

#[test]
fn off_npn_with_led_load_is_not_singular() {
  let out = run(
    r#"
    {"name":"V1","model":"vsource","nodes":["vcc","0"],"params":{"dc":5}},
    {"name":"R1","model":"resistor","nodes":["vcc","a"],"params":{"r":150}},
    {"name":"D1","model":"led","nodes":["a","c"],"params":{}},
    {"name":"Q1","model":"bjt","nodes":["c","b","0"],"params":{}},
    {"name":"RB","model":"resistor","nodes":["b","0"],"params":{"r":"10k"}}"#,
  );
  assert!(out.nodes["a"] > 4.0);
}

fn ekv_current(vgs: f64, vds: f64, beta: f64, vto: f64, n: f64) -> f64 {
  let vt = 0.025865;
  let vp = (vgs - vto) / n;
  let soft = |x: f64| (1.0 + x.exp()).ln();
  2.0 * n * beta * vt * vt * (soft(vp / (2.0 * vt)).powi(2) - soft((vp - vds) / (2.0 * vt)).powi(2))
}

#[test]
fn ekv_nmos_strong_inversion() {
  let result = run(
    r#"{"name":"V1","model":"vsource","nodes":["vdd","0"],"params":{"dc":10}},
      {"name":"V2","model":"vsource","nodes":["g","0"],"params":{"dc":3}},
      {"name":"RD","model":"resistor","nodes":["vdd","d"],"params":{"r":"10k"}},
      {"name":"M1","model":"mosfet","nodes":["d","g","0","0"],"params":{"level":1}}"#,
  );
  let vds = result.nodes["d"];
  near((10.0 - vds) / 1e4, ekv_current(3.0, vds, 2e-4, 1.0, 1.3), 1e-7);
  near(vds, 10.0 - 1e4 * 2e-4 / 2.6 * 4.0, 0.02);
}

#[test]
fn ekv_nmos_subthreshold_is_exponential() {
  let mut currents = Vec::new();
  for gate in [0.6, 0.7] {
    let result = run(&format!(
      r#"{{"name":"V1","model":"vsource","nodes":["vdd","0"],"params":{{"dc":1}}}},
      {{"name":"V2","model":"vsource","nodes":["g","0"],"params":{{"dc":{gate}}}}},
      {{"name":"RD","model":"resistor","nodes":["vdd","d"],"params":{{"r":"1Meg"}}}},
      {{"name":"M1","model":"mosfet","nodes":["d","g","0","0"],"params":{{"level":1,"w":"1m","l":"1u"}}}}"#
    ));
    let vds = result.nodes["d"];
    let current = (1.0 - vds) / 1e6;
    near(current, ekv_current(gate, vds, 2e-2, 1.0, 1.3), current * 0.02);
    currents.push(current);
  }
  let slope = 0.1 / (currents[1] / currents[0]).ln();
  near(slope, 1.3 * 0.025865, 0.004);
}

#[test]
fn ekv_converges_across_bias_sweep() {
  for gate in [0.0, 0.8, 1.5, 3.0, 8.0, 15.0] {
    for drain in ["100", "10k", "1Meg"] {
      for kind in [0, 1] {
        let (gate, supply, nodes) = if kind == 0 { (gate, 10.0, r#"["d","g","0","0"]"#) } else { (10.0 - gate, 10.0, r#"["d","g","vdd","vdd"]"#) };
        let load = if kind == 0 { r#"["vdd","d"]"# } else { r#"["d","0"]"# };
        let result = run(&format!(
          r#"{{"name":"V1","model":"vsource","nodes":["vdd","0"],"params":{{"dc":{supply}}}}},
          {{"name":"V2","model":"vsource","nodes":["g","0"],"params":{{"dc":{gate}}}}},
          {{"name":"RD","model":"resistor","nodes":{load},"params":{{"r":"{drain}"}}}},
          {{"name":"M1","model":"mosfet","nodes":{nodes},"params":{{"level":1,"type":{kind},"vto":{vto},"lambda":0.02,"gamma":0.4}}}}"#,
          vto = if kind == 0 { 1.0 } else { -1.0 }
        ));
        let vd = result.nodes["d"];
        assert!((0.0..=10.0).contains(&vd), "kind {kind} gate {gate} drain {drain}: {vd}");
      }
    }
  }
}
