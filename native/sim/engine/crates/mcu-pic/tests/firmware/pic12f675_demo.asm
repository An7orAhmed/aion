
  #include <p12f675.inc>
  __config _INTRC_OSC_NOCLKOUT & _WDT_OFF & _PWRTE_OFF & _MCLRE_OFF & _BODEN_OFF & _CP_OFF & _CPD_OFF
  errorlevel -302
count1 equ 0x20
count2 equ 0x21
  org 0
  goto start
  org 4
  bcf INTCON, T0IF
  movlw 0x04
  xorwf GPIO, F
  retfie
start
  bsf STATUS, RP0
  call 0x3FF
  movwf OSCCAL
  movlw 0x11
  movwf ANSEL
  movlw 0x01
  movwf TRISIO
  movlw 0x07
  movwf OPTION_REG
  bcf STATUS, RP0
  movlw 0x07
  movwf CMCON
  clrf GPIO
  movlw 0x81
  movwf ADCON0
  bsf INTCON, T0IE
  bsf INTCON, GIE
loop
  bsf ADCON0, GO
wait
  btfsc ADCON0, GO
  goto wait
  movf ADRESH, W
  sublw 0x01
  btfss STATUS, C
  goto level_up
  bcf GPIO, 1
  goto loop
level_up
  bsf GPIO, 1
  goto loop
  end
