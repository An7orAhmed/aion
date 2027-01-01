#include <xc.h>

#pragma config FPR = XT_PLL4
#pragma config FOS = PRI
#pragma config FCKSMEN = CSW_FSCM_OFF
#pragma config WDT = WDT_OFF
#pragma config FPWRT = PWRT_OFF
#pragma config MCLRE = MCLR_EN

#define FCY 7372800UL

static volatile unsigned int ticks;
static volatile char received;

void __attribute__((interrupt, no_auto_psv)) _T1Interrupt(void) {
  IFS0bits.T1IF = 0;
  ticks++;
  if (ticks % 5 == 0) {
    LATDbits.LATD1 ^= 1;
  }
}

void __attribute__((interrupt, no_auto_psv)) _U1RXInterrupt(void) {
  IFS0bits.U1RXIF = 0;
  while (U1STAbits.URXDA) {
    received = U1RXREG;
  }
}

static void put(char value) {
  while (U1STAbits.UTXBF);
  U1TXREG = value;
}

static void print(const char *text) {
  while (*text) {
    put(*text++);
  }
}

static void print_number(long value) {
  char digits[12];
  int count = 0;
  if (value < 0) {
    put('-');
    value = -value;
  }
  do {
    digits[count++] = '0' + value % 10;
    value /= 10;
  } while (value);
  while (count) {
    put(digits[--count]);
  }
}

static unsigned int read_adc(void) {
  ADCON1bits.SAMP = 1;
  while (!ADCON1bits.DONE);
  return ADCBUF0;
}

int main(void) {
  TRISD = 0xFFFC;
  LATD = 0;
  ADPCFG = 0xFFFE;
  ADCHS = 0;
  ADCSSL = 0;
  ADCON3 = 0x1F02;
  ADCON2 = 0;
  ADCON1 = 0x00E0;
  ADCON1bits.ADON = 1;

  U1BRG = FCY / 16 / 115200 - 1;
  U1MODE = 0x8000;
  U1STA = 0x0400;
  IFS0bits.U1RXIF = 0;
  IEC0bits.U1RXIE = 1;

  PR1 = FCY / 64 / 10 - 1;
  T1CON = 0x8020;
  IFS0bits.T1IF = 0;
  IEC0bits.T1IE = 1;

  PR2 = 1023;
  OC1RS = 0;
  OC1R = 0;
  OC1CON = 0x0006;
  T2CON = 0x8000;

  print("dsPIC ready\r\n");
  long scaled = __builtin_mulss(-123, 456);
  print_number(scaled / 7);
  print("\r\n");
  unsigned int last = 0xFFFF;
  while (1) {
    unsigned int level = read_adc();
    OC1RS = level;
    if (ticks != last && ticks % 10 == 0) {
      last = ticks;
      print("AN0=");
      print_number(level);
      print("\r\n");
    }
    if (received) {
      put(received + 1);
      received = 0;
    }
  }
}
