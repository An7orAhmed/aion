use khdl::logic::Bit;
use khdl::model::{DEFAULT_TEMPERATURE, Model};
use khdl::compile;
use sim_digital::Instance;

fn instance(source: &str) -> (Model, Instance) {
  let model = compile(source).unwrap_or_else(|errors| panic!("{errors:#?}")).remove(0);
  let params = model.resolve_params(&[], DEFAULT_TEMPERATURE).unwrap();
  let design = model.digital.clone().unwrap();
  let instance = Instance::new(design, &params);
  (model, instance)
}

fn pin(model: &Model, name: &str) -> usize {
  model.ports.iter().position(|port| port == name).unwrap()
}

fn bus(model: &Model, instance: &Instance, name: &str, width: usize) -> Option<u64> {
  let mut value = 0;
  for bit in 0..width {
    match instance.pin_value(pin(model, &format!("{name}[{bit}]"))) {
      Bit::One => value |= 1 << bit,
      Bit::Zero => {}
      _ => return None,
    }
  }
  Some(value)
}

fn clock(model: &Model, instance: &mut Instance, start: f64, period: f64, cycles: usize) {
  let clk = pin(model, "clk");
  for cycle in 0..cycles {
    let time = start + cycle as f64 * period;
    instance.set_input(clk, Bit::One, time);
    instance.set_input(clk, Bit::Zero, time + period / 2.0);
  }
  instance.run_until(start + cycles as f64 * period);
}

#[test]
fn inverter_reports_delayed_change() {
  let (model, mut instance) = instance("module inv(a, y); input a; output y; assign #5n y = ~a; endmodule");
  let a = pin(&model, "a");
  let y = pin(&model, "y");
  instance.set_input(a, Bit::Zero, 0.0);
  let changes = instance.run_until(0.0);
  assert!(changes.is_empty());
  assert_eq!(instance.next_time(), Some(5e-9));
  let changes = instance.run_until(1e-6);
  assert_eq!(changes, [(y, 5e-9, Bit::One)]);
  instance.set_input(a, Bit::One, 2e-6);
  let changes = instance.run_until(3e-6);
  assert_eq!(changes.len(), 1);
  assert!((changes[0].1 - (2e-6 + 5e-9)).abs() < 1e-15);
  assert_eq!(changes[0].2, Bit::Zero);
}

#[test]
fn inertial_delay_swallows_short_pulses() {
  let (model, mut instance) = instance("module b(a, y); input a; output y; assign #10n y = a; endmodule");
  let a = pin(&model, "a");
  instance.set_input(a, Bit::Zero, 0.0);
  instance.run_until(1e-6);
  instance.set_input(a, Bit::One, 2e-6);
  instance.set_input(a, Bit::Zero, 2e-6 + 3e-9);
  assert!(instance.run_until(3e-6).is_empty());
}

#[test]
fn floating_input_gives_x() {
  let (model, mut instance) = instance("module g(a, b, y); input a, b; output y; assign y = a & b; endmodule");
  instance.set_input(pin(&model, "b"), Bit::Zero, 0.0);
  instance.run_until(0.0);
  assert_eq!(instance.pin_value(pin(&model, "y")), Bit::Zero);
  instance.set_input(pin(&model, "b"), Bit::One, 1.0);
  instance.run_until(1.0);
  assert_eq!(instance.pin_value(pin(&model, "y")), Bit::X);
}

#[test]
fn d_flip_flop_with_reset() {
  let (model, mut instance) = instance(
    "module dff(clk, rst, d, q);
      input clk, rst, d;
      output reg q;
      always @(posedge clk or posedge rst)
        if (rst) q <= 1'b0; else q <= d;
    endmodule",
  );
  let (clk, rst, d, q) = (pin(&model, "clk"), pin(&model, "rst"), pin(&model, "d"), pin(&model, "q"));
  instance.set_input(clk, Bit::Zero, 0.0);
  instance.set_input(rst, Bit::Zero, 0.0);
  instance.set_input(d, Bit::One, 0.0);
  instance.run_until(0.0);
  assert_eq!(instance.pin_value(q), Bit::X);
  instance.set_input(clk, Bit::One, 1.0);
  instance.run_until(1.0);
  assert_eq!(instance.pin_value(q), Bit::One);
  instance.set_input(d, Bit::Zero, 1.5);
  instance.run_until(1.5);
  assert_eq!(instance.pin_value(q), Bit::One);
  instance.set_input(rst, Bit::One, 2.0);
  let changes = instance.run_until(2.0);
  assert_eq!(changes, [(q, 2.0, Bit::Zero)]);
}

#[test]
fn counter_counts_and_wraps() {
  let (model, mut instance) = instance(
    "module count(clk, q);
      input clk;
      output reg [3:0] q = 4'd14;
      always @(posedge clk) q <= q + 1;
    endmodule",
  );
  instance.set_input(pin(&model, "clk"), Bit::Zero, 0.0);
  instance.run_until(0.0);
  assert_eq!(bus(&model, &instance, "q", 4), Some(14));
  clock(&model, &mut instance, 1.0, 1.0, 3);
  assert_eq!(bus(&model, &instance, "q", 4), Some(1));
}

#[test]
fn nonblocking_swap_shift_register() {
  let (model, mut instance) = instance(
    "module sr(clk, d, q);
      input clk, d;
      output [2:0] q;
      reg a = 0, b = 0, c = 0;
      assign q = {c, b, a};
      always @(posedge clk) begin
        a <= d;
        b <= a;
        c <= b;
      end
    endmodule",
  );
  instance.set_input(pin(&model, "d"), Bit::One, 0.0);
  instance.set_input(pin(&model, "clk"), Bit::Zero, 0.0);
  instance.run_until(0.0);
  assert_eq!(bus(&model, &instance, "q", 3), Some(0));
  clock(&model, &mut instance, 1.0, 1.0, 1);
  assert_eq!(bus(&model, &instance, "q", 3), Some(1));
  clock(&model, &mut instance, 2.0, 1.0, 2);
  assert_eq!(bus(&model, &instance, "q", 3), Some(7));
}

#[test]
fn combinational_case_decoder() {
  let (model, mut instance) = instance(
    "module dec(s, y);
      input [1:0] s;
      output reg [3:0] y;
      always @* case (s)
        2'd0: y = 4'b0001;
        2'd1: y = 4'b0010;
        2'd2: y = 4'b0100;
        default: y = 4'b1000;
      endcase
    endmodule",
  );
  for value in 0..4u64 {
    let time = value as f64;
    instance.set_input(pin(&model, "s[0]"), if value & 1 == 1 { Bit::One } else { Bit::Zero }, time);
    instance.set_input(pin(&model, "s[1]"), if value & 2 == 2 { Bit::One } else { Bit::Zero }, time);
    instance.run_until(time);
    assert_eq!(bus(&model, &instance, "y", 4), Some(1 << value));
  }
}

#[test]
fn initial_clock_generator_with_params() {
  let (model, mut instance) = instance(
    "module osc(clk);
      parameter real period = 10n;
      output reg clk;
      initial begin
        clk = 0;
        forever #(period / 2) clk = ~clk;
      end
    endmodule",
  );
  let clk = pin(&model, "clk");
  let changes = instance.run_until(26e-9);
  let times: Vec<f64> = changes.iter().map(|change| change.1).collect();
  assert_eq!(changes[0], (clk, 0.0, Bit::Zero));
  assert_eq!(times.len(), 6);
  assert!((times[5] - 25e-9).abs() < 1e-15);
}

#[test]
fn tristate_inout_resolves_with_external() {
  let (model, mut instance) = instance(
    "module tri1(en, a, y);
      input en, a;
      inout y;
      assign y = en ? a : 1'bz;
    endmodule",
  );
  let (en, a, y) = (pin(&model, "en"), pin(&model, "a"), pin(&model, "y"));
  instance.set_input(en, Bit::Zero, 0.0);
  instance.set_input(a, Bit::One, 0.0);
  instance.run_until(0.0);
  assert_eq!(instance.pin_value(y), Bit::Z);
  instance.set_input(en, Bit::One, 1.0);
  instance.run_until(1.0);
  assert_eq!(instance.pin_value(y), Bit::One);
}

#[test]
fn self_loop_settles_at_x() {
  let (_, mut instance) = instance("module loop1(y); output y; wire w; assign w = ~w; assign y = w; endmodule");
  instance.run_until(1.0);
  assert!(!instance.stalled());
}

fn instance_with_feedback() -> (Model, Instance) {
  instance(
    "module loop2(a, y);
      input a; output y;
      wire w;
      assign w = a ? ~w : 1'b0;
      assign y = w;
    endmodule",
  )
}

#[test]
fn feedback_loop_with_enable_stalls() {
  let (model, mut instance) = instance_with_feedback();
  instance.set_input(pin(&model, "a"), Bit::Zero, 0.0);
  instance.run_until(0.0);
  assert!(!instance.stalled());
  instance.set_input(pin(&model, "a"), Bit::One, 1.0);
  instance.run_until(1.0);
  assert!(instance.stalled());
}

#[test]
fn doc_dff_with_intra_assignment_delay() {
  let (model, mut instance) = instance(
    "(* kit_symbol=\"dff\", kit_category=\"digital\", kit_prefix=\"U\" *)
    module dff(d, clk, rst, q, qn);
      input d, clk, rst;
      output q, qn;
      reg q;
      parameter real tpd = 10n;
      assign #tpd qn = ~q;
      always @(posedge clk or posedge rst)
        if (rst) q <= #tpd 1'b0;
        else q <= #tpd d;
    endmodule",
  );
  let (d, clk, rst, q, qn) = (pin(&model, "d"), pin(&model, "clk"), pin(&model, "rst"), pin(&model, "q"), pin(&model, "qn"));
  instance.set_input(d, Bit::One, 0.0);
  instance.set_input(clk, Bit::Zero, 0.0);
  instance.set_input(rst, Bit::Zero, 0.0);
  instance.set_input(clk, Bit::One, 1e-6);
  let changes = instance.run_until(2e-6);
  assert_eq!(changes.len(), 2, "{changes:?}");
  assert_eq!(changes[0].0, q);
  assert!((changes[0].1 - 1.01e-6).abs() < 1e-15);
  assert_eq!((changes[1].0, changes[1].2), (qn, Bit::Zero));
  assert!((changes[1].1 - 1.02e-6).abs() < 1e-15);
}
