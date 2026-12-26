const LAW = ['Law', 'The law of {{country}} applies. The parties first try to solve a dispute by talking, then in the courts of {{city}}.']
const WHOLE = ['Whole agreement', 'This paper is the whole agreement. A change counts only in writing and signed by both. If one rule is not valid, the others stay.']

export const CONTRACTS = {
  service: {
    title: 'Service agreement',
    parties: 'Between {{provider}} (the Provider) and {{client}} (the Client).',
    rules: [
      ['Work', 'The Provider does this work: {{work}}. Work outside this needs a new written agreement on price and time.'],
      ['Time', 'The work starts on {{start}} and is delivered by {{end}}. If the Client is late with material or answers, the date moves by the same time.'],
      ['Price and payment', 'The Client pays {{price}}. {{advance}} is paid before the start, the rest within {{days}} days after delivery.'],
      ['Changes', 'The price includes {{revisions}} rounds of changes to the agreed work.'],
      ['Acceptance', 'The Client checks the work within {{check_days}} days after delivery and reports faults in writing. After this time the work counts as accepted.'],
      ['Ownership', 'The finished work belongs to the Client after full payment. Tools, libraries and knowledge the Provider had before stay with the Provider, and the Client may use them as part of the work.'],
      ['Secrecy', 'Both parties keep private information of the other secret, also after the end of this agreement.'],
      ['Faults', 'The Provider repairs faults in the agreed work without cost for {{warranty}} after delivery.'],
      ['Limit', 'As far as the law allows, the Provider is liable up to the price paid under this agreement.'],
      ['Ending', 'Each party can end this agreement in writing with {{notice}} notice. The Client pays for the work done until then.'],
      LAW, WHOLE
    ]
  },
  nda: {
    title: 'Secrecy agreement',
    parties: 'Between {{first}} and {{second}}. Each can give and receive secret information.',
    rules: [
      ['Purpose', 'The parties share information only for this purpose: {{purpose}}.'],
      ['Secret information', 'Secret is all information that is not public and that one party gives to the other, in any form, when it is marked as secret or is clearly secret by its nature.'],
      ['Duties', 'The receiver uses the information only for the purpose, protects it like its own secrets, and shares it only with people who need it and who have the same duty.'],
      ['Not secret', 'This does not cover information that is public without a breach, that the receiver already had, that it got lawfully from others, or that it made alone. If a law or court demands it, the receiver may share what is needed and tells the other party first when that is allowed.'],
      ['Return', 'On request the receiver gives back or deletes all secret information within {{return_days}} days.'],
      ['Time', 'This agreement starts on {{start}}. The duty of secrecy lasts {{years}} years.'],
      ['No rights', 'Nobody gets a licence or any other right in the information.'],
      LAW, WHOLE
    ]
  },
  rent: {
    title: 'Rental agreement',
    parties: 'Between {{owner}} (the Owner) and {{tenant}} (the Tenant).',
    rules: [
      ['Place', 'The Owner rents out: {{place}}. It is used for {{use}} only.'],
      ['Time', 'The rent time starts on {{start}} and ends on {{end}}.'],
      ['Rent', 'The rent is {{rent}} per month, paid by day {{pay_day}} of each month.'],
      ['Deposit', 'The Tenant pays a deposit of {{deposit}}. The Owner gives it back within {{return_days}} days after the end, less unpaid rent and damage beyond normal wear, with a written list.'],
      ['Bills', 'The Tenant pays for: {{bills}}. The Owner pays the other costs and taxes of the place.'],
      ['Care', 'The Tenant keeps the place clean and reports damage at once. The Owner does large repairs in good time. Changes to the building need written consent.'],
      ['Visits', 'The Owner may enter after {{visit_notice}} notice, or at once in an emergency.'],
      ['Passing on', 'The Tenant does not rent the place to others without written consent.'],
      ['Ending', 'Each party can end the agreement in writing with {{notice}} notice, as far as the law allows it.'],
      LAW, WHOLE
    ]
  },
  job: {
    title: 'Employment agreement',
    parties: 'Between {{employer}} (the Employer) and {{employee}} (the Employee).',
    rules: [
      ['Job', 'The Employee works as {{role}} at {{workplace}} and reports to {{manager}}.'],
      ['Start and trial', 'The job starts on {{start}}. The first {{trial}} are a trial time.'],
      ['Pay', 'The pay is {{pay}} before tax, paid {{pay_time}}. Extra benefits: {{benefits}}.'],
      ['Hours', 'The work time is {{hours}}. Overtime is paid as the law says.'],
      ['Leave', 'The Employee has {{leave}} of paid leave per year, plus public holidays and sick leave as the law says.'],
      ['Secrecy', 'The Employee keeps business secrets, during the job and after it.'],
      ['Work results', 'Results made as part of the job belong to the Employer, as far as the law allows.'],
      ['Ending', 'After the trial time each party can end the job in writing with {{notice}} notice. Rights from the labour law always stay.'],
      LAW, WHOLE
    ]
  },
  sale: {
    title: 'Sale agreement',
    parties: 'Between {{seller}} (the Seller) and {{buyer}} (the Buyer).',
    rules: [
      ['Goods', 'The Seller sells: {{goods}}. Serial number or marks: {{marks}}.'],
      ['Price', 'The price is {{price}}, paid by {{payment}} until {{pay_date}}.'],
      ['Handover', 'The goods are handed over on {{handover}} at {{handover_place}}. From then on the Buyer carries the risk.'],
      ['Ownership', 'The goods belong to the Buyer after full payment. The Seller states that the goods are theirs and free from debts and rights of others.'],
      ['Condition', 'Known faults: {{faults}}. The Buyer could check the goods before signing. Warranty: {{warranty}}.'],
      LAW, WHOLE
    ]
  }
}
