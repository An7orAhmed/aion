#pragma config FOSC = HS, WDTE = OFF, PWRTE = OFF, BOREN = OFF, LVP = OFF, CPD = OFF, WRT = OFF, CP = OFF
#include <xc.h>
#include <stdio.h>
#define _XTAL_FREQ 20000000
volatile unsigned int ticks;
void __interrupt() isr(void) {
  if (TMR0IF) { TMR0IF = 0; ticks++; }
}
void putch(char c) { while (!TXIF); TXREG = c; }
unsigned int adc(unsigned char channel) {
  ADCON0 = (unsigned char)(0x81 | (channel << 3));
  __delay_us(20);
  GO_nDONE = 1;
  while (GO_nDONE);
  return ((unsigned int)ADRESH << 8) | ADRESL;
}
void main(void) {
  TRISB = 0x00; PORTB = 0;
  TRISC = 0x80;
  SPBRG = 129; TXSTA = 0x24; RCSTA = 0x90;
  ADCON1 = 0x8E;
  PR2 = 249; T2CON = 0x05; CCP1CON = 0x0C; CCPR1L = 0;
  OPTION_REG = 0x07; TMR0IE = 1; GIE = 1;
  printf("PIC ready\r\n");
  unsigned int last = 0;
  while (1) {
    unsigned int value = adc(0);
    CCPR1L = (unsigned char)(value >> 2);
    if (ticks - last >= 76) {
      last = ticks;
      RB0 = !RB0;
      printf("A0=%u\r\n", value);
    }
    if (RCIF) { char c = RCREG; putch(c); }
  }
}
