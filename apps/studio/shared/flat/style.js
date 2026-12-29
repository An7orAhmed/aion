const BANGLA = '"Kohinoor Bangla","Bangla Sangam MN"'
const FACES = {
  bold: `"Avenir Next","Avenir",${BANGLA},system-ui,sans-serif`,
  clean: `"Helvetica Neue",${BANGLA},system-ui,sans-serif`,
  narrow: `"Avenir Next Condensed","DIN Condensed",${BANGLA},sans-serif`,
  tech: `"SF Mono",Menlo,${BANGLA},monospace`,
  serif: `"New York","Baskerville",Georgia,"Bangla MN",${BANGLA},serif`,
  round: `ui-rounded,"SF Pro Rounded","Arial Rounded MT Bold",${BANGLA},sans-serif`,
  hand: `"Bradley Hand","Noteworthy",${BANGLA},cursive`
}
const GRAIN = 'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'220\' height=\'220\'%3E%3Cfilter id=\'n\'%3E%3CfeTurbulence type=\'fractalNoise\' baseFrequency=\'.9\' numOctaves=\'2\'/%3E%3CfeColorMatrix values=\'0 0 0 0 .5 0 0 0 0 .5 0 0 0 0 .5 0 0 0 .9 0\'/%3E%3C/filter%3E%3Crect width=\'220\' height=\'220\' filter=\'url(%23n)\'/%3E%3C/svg%3E")'

export const flatStyle = font => `
#aion-stage{position:fixed;inset:0;overflow:hidden;transform-origin:50% 50%;will-change:transform;z-index:0}
.f-back{position:absolute;inset:0;width:100%;height:100%;z-index:-2}
#aion-flat{position:absolute;inset:0;--in:6vmin;font-family:${FACES[font] || FACES.bold};color:var(--text);z-index:2}
#aion-flat.over{color:var(--over)}
${Object.entries(FACES).map(([name, face]) => `.f-font-${name}{font-family:${face}!important}`).join('')}
.f-place{position:absolute;display:flex;flex-direction:column;gap:2.6vmin;left:var(--in);right:var(--in);align-items:center;text-align:center}
.f-top{top:calc(var(--in)*1.5)}.f-bottom{bottom:calc(var(--in)*2.2)}
.f-center{top:0;bottom:0;justify-content:center}
.f-left,.f-right{max-width:46vw}
.f-left{right:auto;align-items:flex-start;text-align:left}.f-right{left:auto;align-items:flex-end;text-align:right}
.f-left:not(.f-top):not(.f-bottom),.f-right:not(.f-top):not(.f-bottom){top:0;bottom:0;justify-content:center}
.f-free{right:auto;transform:translate(-50%,-50%);width:max-content;max-width:88vw}
.tall .f-left,.tall .f-right{max-width:70vw}
.f-text{display:block;max-width:100%}
.f-word{display:inline-block;white-space:nowrap;vertical-align:top}
.f-masked .f-word{padding:.12em .04em .16em;margin:-.12em -.04em -.16em;clip-path:inset(-1em -1em 0 -1em)}
.f-bit{display:inline-block;will-change:transform}
.f-mark{color:var(--accent)}
.f-title{font-size:11.5vmin;font-weight:800;line-height:1.04;letter-spacing:-.018em}
.tall .f-title{font-size:13vmin}
.f-note{font-size:4vmin;font-weight:600;line-height:1.35;opacity:.92}
.over .f-title,.over .f-note,.over .f-count,.over .f-quote{text-shadow:0 .03em .12em var(--shade),0 0 .7em var(--shade)}
.f-badge{font-size:3.6vmin;font-weight:800;background:var(--accent);color:var(--bg);padding:.35em .9em;border-radius:9em}
.f-chips{display:flex;flex-wrap:wrap;gap:1.6vmin;justify-content:inherit;font-size:3.7vmin;font-weight:700;justify-content:center}
.f-chip{background:var(--panel);color:var(--text);padding:.45em .95em;border-radius:9em;box-shadow:0 .5vmin 2vmin rgba(0,0,0,.18)}
.f-list{display:grid;gap:2vmin;font-size:4.6vmin;font-weight:650;text-align:left}
.f-row{padding:.55em .9em .55em 1.1em;background:var(--panel);border-radius:.55em;border-left:.28em solid var(--accent);box-shadow:0 .5vmin 2vmin rgba(0,0,0,.16)}
.f-quote{font-size:6.4vmin;font-weight:600;line-height:1.3;max-width:84vw}
.f-by{font-size:.55em;margin-top:.8em;color:var(--accent)}
.tall .f-bottom{bottom:17vh}
.f-list,.f-steps,.f-bars,.f-chart,.f-ring{color:var(--text)}
.over .f-bars,.over .f-chart,.over .f-ring{color:var(--over)}
.f-lower{font-size:4vmin;background:var(--accent);color:var(--bg);padding:.5em 1em;display:grid;text-align:left}
.f-lower b{font-weight:800}.f-lower span{font-size:.7em;font-weight:600}
.f-count{display:grid;justify-items:center;font-size:17vmin;line-height:1}
.f-count b{font-weight:850;font-variant-numeric:tabular-nums;color:var(--accent);letter-spacing:-.03em}
.f-count span{font-size:.24em;font-weight:650;margin-top:.5em}
.f-ring{position:relative;width:44vmin;display:grid;place-items:center;font-size:9vmin}
.f-ring svg{width:100%}.f-ring b{position:absolute;top:22vmin;transform:translateY(-50%);font-variant-numeric:tabular-nums}
.f-ring span{font-size:3.8vmin;font-weight:650;margin-top:1.4vmin}
.f-line{stroke:var(--accent)}.f-track{stroke:var(--panel)}
.f-bars{display:grid;gap:2.6vmin;width:min(84vw,120vmin);font-size:3.9vmin;font-weight:650}
.f-bar{display:grid;grid-template-columns:minmax(18%,auto) 1fr 5.4em;gap:2vmin;align-items:center;text-align:left}
.f-slot{height:1.35em;background:color-mix(in srgb,var(--panel) 70%,transparent);border-radius:.4em;overflow:hidden}
.f-slot i{display:block;height:100%;border-radius:.4em;background:var(--muted)}.f-most i{background:var(--accent)}
.f-bar b{font-variant-numeric:tabular-nums}
.f-chart{width:min(84vw,130vmin);font-size:3.8vmin;font-weight:650;display:grid;gap:1.4vmin}
.f-chart svg{width:100%;overflow:visible}.f-area{fill:var(--accent);opacity:.16}.f-dot{fill:var(--accent)}.f-grid{stroke:var(--muted);stroke-width:.3;opacity:.4}
.f-steps{display:flex;align-items:center;gap:1.4vmin;font-size:3.9vmin;font-weight:700}
.tall .f-steps{flex-direction:column}
.f-step{background:var(--panel);padding:.8em 1em;border-radius:.7em;border:.12em solid transparent;box-shadow:0 .6vmin 2.4vmin rgba(0,0,0,.2)}
.f-now{border-color:var(--accent)}
.f-arrow{width:7vmin;height:.7vmin;background:var(--accent);transform:scaleX(var(--k,0));transform-origin:0 50%;clip-path:polygon(0 30%,100% 30%,100% 70%,0 70%)}
.tall .f-arrow{width:.7vmin;height:5vmin;transform:scaleY(var(--k,0));transform-origin:50% 0;clip-path:none}
.f-versus{display:grid;grid-template-columns:1fr auto 1fr;align-items:center;gap:2vmin;width:88vw;font-size:5.4vmin;font-weight:800}
.tall .f-versus{grid-template-columns:1fr;justify-items:stretch}
.f-side{background:var(--panel);padding:1.1em .8em;border-radius:.5em}.f-other{background:var(--accent);color:var(--bg)}
.f-code{margin:0;font:600 3.2vmin/1.55 "SF Mono",Menlo,monospace;text-align:left;background:#0b0f16;color:#dbe7f5;padding:1.3em 1.5em;border-radius:.8em;box-shadow:0 1.6vmin 6vmin rgba(0,0,0,.4);white-space:pre-wrap;max-width:88vw;border-top:1.4em solid #1b2331}
.f-unseen{visibility:hidden}.f-caret{display:inline-block;width:.55em;height:1.05em;margin-right:-.55em;vertical-align:text-bottom;background:var(--accent)}
.f-picture{border-radius:2vmin;box-shadow:0 2vmin 7vmin rgba(0,0,0,.35);max-height:66vh;object-fit:contain}
.f-draw{overflow:visible;max-height:60vh}
.f-veil,.f-over{position:fixed;inset:0;pointer-events:none;z-index:5}.f-veil{opacity:0}
.f-fx-leak{inset:-40%;mix-blend-mode:screen;background:radial-gradient(ellipse 22% 60% at 35% 50%,rgba(255,140,50,.42),transparent),radial-gradient(ellipse 14% 50% at 70% 50%,rgba(255,60,110,.3),transparent)}
.f-fx-bars{background:linear-gradient(#000 11%,transparent 11%,transparent 89%,#000 89%)}
.f-fx-scan{background:repeating-linear-gradient(rgba(0,0,0,.2) 0 2px,transparent 2px 5px)}
.f-fx-grain{background:${GRAIN};mix-blend-mode:overlay;opacity:.5}
.f-fx-vignette{background:radial-gradient(ellipse at center,transparent 50%,rgba(0,0,0,.55))}
.tall .f-chips{font-size:5vmin}.tall .f-steps{font-size:7.4vmin}.tall .f-note{font-size:5vmin}.tall .f-lower{font-size:5.4vmin}.tall .f-list{font-size:6.8vmin}
.tall .f-count{font-size:27vmin}.tall .f-ring{width:58vmin;font-size:12vmin}.tall .f-ring b{top:29vmin}.tall .f-ring span,.tall .f-chart{font-size:5vmin}
.tall .f-bars{width:86vw;font-size:5.4vmin;gap:4vmin}.tall .f-slot{height:1.9em}.tall .f-quote{font-size:8.6vmin}.tall .f-code{font-size:4.2vmin}.tall .f-versus{font-size:7.4vmin}
`
