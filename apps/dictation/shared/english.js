const WORDS = `
GitHub গিটহাব গিথাব গিটহাভ গিথার|Git গিট|GitLab গিটল্যাব|push পুশ|pull পুল|commit কমিট|branch ব্রাঞ্চ ব্রাঞ্জ ব্র্যাঞ্চ|merge মার্জ|repo রিপো|repository রিপোজিটরি রিপোজিটোরি|clone ক্লোন|deploy ডিপ্লয় ডেপ্লয়|release রিলিজ|version ভার্সন ভার্শন|issue ইস্যু
Chrome ক্রোম|Safari সাফারি|Firefox ফায়ারফক্স|browser ব্রাউজার|website ওয়েবসাইট ওয়েবসাইট|web ওয়েব|Google গুগল|YouTube ইউটিউব|Facebook ফেসবুক|WhatsApp হোয়াটসঅ্যাপ হোয়াটস্যাপ হোয়াটসআপ|Messenger মেসেঞ্জার|Gmail জিমেইল|email ইমেইল ইমেল|Instagram ইনস্টাগ্রাম|Telegram টেলিগ্রাম|LinkedIn লিংকডইন|Finder ফাইন্ডার|Mac ম্যাক|Windows উইন্ডোজ|Android অ্যান্ড্রয়েড এন্ড্রয়েড|iPhone আইফোন|Excel এক্সেল|PDF পিডিএফ|Photoshop ফটোশপ|Figma ফিগমা|Vercel ভার্সেল|Docker ডকার|Linux লিনাক্স|Arduino আরডুইনো|Kaggle ক্যাগল|Daraz দারাজ|Claude ক্লড|AI এআই
login লগইন লগিন|logout লগআউট|sign in সাইনইন|password পাসওয়ার্ড|account অ্যাকাউন্ট একাউন্ট এ্যাকাউন্ট|profile প্রোফাইল|user ইউজার|admin অ্যাডমিন এডমিন|username ইউজারনেম
button বাটন বোতাম|click ক্লিক|press প্রেস|scroll স্ক্রল|type টাইপ|select সিলেক্ট|search সার্চ|copy কপি|paste পেস্ট|cut কাট|undo আনডু|save সেভ|download ডাউনলোড|upload আপলোড|open ওপেন|close ক্লোজ|delete ডিলিট|remove রিমুভ|add অ্যাড এড|edit এডিট|update আপডেট|create ক্রিয়েট|cancel ক্যানসেল|submit সাবমিট|send সেন্ড|share শেয়ার|refresh রিফ্রেশ|reload রিলোড|restart রিস্টার্ট|start স্টার্ট|stop স্টপ|run রান|build বিল্ড|test টেস্ট|check চেক|fix ফিক্স|install ইনস্টল ইন্সটল|uninstall আনইনস্টল|setup সেটআপ|connect কানেক্ট|disconnect ডিসকানেক্ট|enable এনাবল|disable ডিসেবল|reset রিসেট|print প্রিন্ট|export এক্সপোর্ট|import ইমপোর্ট|sync সিঙ্ক|scan স্ক্যান|record রেকর্ড|play প্লে|pause পজ|zoom জুম|drag ড্র্যাগ|drop ড্রপ
settings সেটিংস সেটিং|menu মেনু|page পেজ পেইজ|tab ট্যাব|window উইন্ডো|screen স্ক্রিন স্ক্রীন|screenshot স্ক্রিনশট|desktop ডেস্কটপ|folder ফোল্ডার|file ফাইল|link লিংক লিঙ্ক|image ইমেজ|video ভিডিও|audio অডিও|icon আইকন|theme থিম|dark ডার্ক|light লাইট|color কালার|font ফন্ট|size সাইজ|header হেডার|footer ফুটার|sidebar সাইডবার|popup পপআপ|modal মোডাল|form ফর্ম|field ফিল্ড|table টেবল|list লিস্ট|card কার্ড|layout লেআউট|design ডিজাইন|animation অ্যানিমেশন এনিমেশন|responsive রেসপনসিভ|dashboard ড্যাশবোর্ড|notification নোটিফিকেশন|message মেসেজ|chat চ্যাট|comment কমেন্ট|post পোস্ট|home হোম|preview প্রিভিউ|thumbnail থাম্বনেইল|title টাইটেল|description ডেসক্রিপশন|caption ক্যাপশন|shortcut শর্টকাট|keyboard কীবোর্ড কিবোর্ড|mouse মাউস
code কোড|project প্রজেক্ট প্রোজেক্ট|app অ্যাপ এপ|software সফটওয়্যার সফটওয়ার|hardware হার্ডওয়্যার হার্ডওয়ার|server সার্ভার|database ডাটাবেজ ডেটাবেস ডাটাবেস|API এপিআই|backend ব্যাকএন্ড ব্যাকেন্ড|frontend ফ্রন্টএন্ড ফ্রন্টেন্ড|function ফাংশন|variable ভেরিয়েবল|class ক্লাস|component কম্পোনেন্ট|package প্যাকেজ|library লাইব্রেরি|framework ফ্রেমওয়ার্ক|script স্ক্রিপ্ট|terminal টার্মিনাল|command কমান্ড|error এরর|bug বাগ|warning ওয়ার্নিং|log লগ|debug ডিবাগ|performance পারফরম্যান্স|security সিকিউরিটি|backup ব্যাকআপ|token টোকেন|model মডেল|agent এজেন্ট|prompt প্রম্পট|tool টুল|feature ফিচার|option অপশন|mode মোড|default ডিফল্ট|custom কাস্টম|template টেমপ্লেট|plugin প্লাগিন|extension এক্সটেনশন|data ডাটা ডেটা|report রিপোর্ট|task টাস্ক|plan প্ল্যান|step স্টেপ|status স্ট্যাটাস|online অনলাইন|offline অফলাইন|network নেটওয়ার্ক|internet ইন্টারনেট|domain ডোমেইন|hosting হোস্টিং|cache ক্যাশ|memory মেমোরি|storage স্টোরেজ
circuit সার্কিট|schematic স্কিমেটিক|PCB পিসিবি|firmware ফার্মওয়্যার ফার্মওয়ার|sensor সেন্সর|board বোর্ড|battery ব্যাটারি|resistor রেজিস্টর|capacitor ক্যাপাসিটর|LED এলইডি|voltage ভোল্টেজ|enclosure এনক্লোজার|robot রোবট
order অর্ডার|product প্রোডাক্ট|customer কাস্টমার|invoice ইনভয়েস|payment পেমেন্ট|delivery ডেলিভারি|stock স্টক|marketing মার্কেটিং|business বিজনেস|office অফিস|meeting মিটিং|please প্লিজ`

const ENDINGS = [
  ['গুলোতে'], ['গুলোকে'], ['গুলোর'], ['গুলো'], ['গুলা'], ['টাতে'], ['টাকে'], ['টার'], ['টাও'], ['টাই'], ['টা'], ['টি'],
  ['ের', 'এর'], ['তে'], ['কে'], ['র', 'এর'], ['ে', 'এ'], ['য়', 'এ'], ['এ'], ['ও'], ['ই']
]
const WORD = /[\u0980-\u09e5\u09f0-\u09ff\u200c\u200d]+/g
const SAME = [[/[\u200c\u200d]/g, ''], [/ী/g, 'ি'], [/ূ/g, 'ু'], [/[ষশ]/g, 'স'], [/ণ/g, 'ন'], [/য(?!়)/g, 'জ'], [/ঙ্?/g, 'ং'], [/ঈ/g, 'ই'], [/্জা/g, '্যা']]

const JOINED = [['লগ ইন', 'লগইন'], ['লগ আউট', 'লগআউট'], ['সাইন ইন', 'সাইনইন'], ['ডক থিম', 'ডার্ক থিম']].map(pair => pair.map(text => text.normalize('NFC')))
const plain = word => SAME.reduce((text, [from, to]) => text.replace(from, to), word.normalize('NFC').replace(/্য/g, '\u0001')).replaceAll('\u0001', '্য')
const known = new Map(WORDS.trim().split(/[|\n]/).flatMap(entry => {
  const [, english, spoken] = entry.match(/^([\x20-\x7e]+?) (\P{ASCII}.*)$/u)
  return spoken.split(' ').map(word => [plain(word), english])
}))
const endings = ENDINGS.map(([end, shown = end]) => [plain(end), shown])

function inEnglish(word) {
  const text = plain(word)
  if (known.has(text)) return known.get(text)
  for (const [end, shown] of endings) {
    const stem = text.endsWith(end) && known.get(text.slice(0, -end.length))
    if (stem) return `${stem} ${shown}`
  }
  return word
}

export const withEnglish = text => JOINED.reduce((said, [from, to]) => said.replaceAll(from, to), text.normalize('NFC')).replace(WORD, inEnglish)
