#!/bin/sh
set -e
cd "$(dirname "$0")"

run() {
  name=$1
  probes=$2
  shift 2
  {
    echo "* $name"
    printf '%s\n' "$@"
    echo ".control"
    echo "set wr_singlescale"
    echo "set wr_vecnames"
    echo "option numdgt=9"
    echo "run"
    echo "wrdata $name.csv $probes"
    echo ".endc"
    echo ".end"
  } > "$name.cir"
  ngspice -b "$name.cir" > /dev/null
  rm "$name.cir"
}

run rc "v(out)" \
  "V1 in 0 PULSE(0 1 0 1n 1n 10 0)" \
  "R1 in out 1k" \
  "C1 out 0 1u" \
  ".tran 50u 5m"

run rl "i(L1)" \
  "V1 in 0 PULSE(0 1 0 1n 1n 10 0)" \
  "R1 in mid 1k" \
  "L1 mid 0 1m" \
  ".tran 50n 5u"

run rlc "v(b)" \
  "V1 in 0 PULSE(0 1 0 1n 1n 10 0)" \
  "R1 in a 10" \
  "L1 a b 1m" \
  "C1 b 0 1u" \
  ".tran 1u 1m"

run halfwave "v(out)" \
  "V1 in 0 SIN(0 10 50)" \
  "D1 in out dmod" \
  "C1 out 0 100u" \
  "R1 out 0 1k" \
  ".model dmod d(is=1e-14 n=1)" \
  ".tran 100u 60m"

run clipper "v(out)" \
  "V1 in 0 SIN(0 5 1k)" \
  "R1 in out 1k" \
  "D1 out hi dmod" \
  "V2 hi 0 DC 2" \
  "D2 lo out dmod" \
  "V3 lo 0 DC -2" \
  ".model dmod d(is=1e-14 n=1)" \
  ".tran 10u 2m"

run zener "v(out)" \
  "V1 in 0 SIN(0 10 1k)" \
  "R1 in out 1k" \
  "D1 0 out zmod" \
  ".model zmod d(is=1e-14 n=1 bv=5.1 ibv=1m)" \
  ".tran 10u 2m"

run bjt "v(c)" \
  "V1 vcc 0 DC 10" \
  "V2 in 0 PULSE(0 5 10u 1u 1u 40u 100u)" \
  "RB in b 10k" \
  "RC vcc c 1k" \
  "Q1 c b 0 qmod" \
  ".model qmod npn(is=1e-14 bf=100 br=2 vaf=80 cje=10p cjc=5p tf=1n tr=50n)" \
  ".tran 200n 200u"

run nmos "v(d)" \
  "V1 vdd 0 DC 5" \
  "V2 g 0 PULSE(0 5 5u 1u 1u 20u 50u)" \
  "RD vdd d 10k" \
  "M1 d g 0 0 mmod L=10u W=100u" \
  ".model mmod nmos(level=1 vto=1 kp=2e-5 lambda=0.02 cgso=1e-7 cgdo=1e-7)" \
  ".tran 100n 100u"

run jfet "v(d)" \
  "V1 vdd 0 DC 10" \
  "V2 g 0 SIN(-1 0.5 1k)" \
  "RD vdd d 5k" \
  "J1 d g 0 jmod" \
  ".model jmod njf(vto=-2 beta=1e-3 lambda=0.01)" \
  ".tran 10u 2m"
