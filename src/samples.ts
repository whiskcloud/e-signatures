// The sample templates a new install starts with. Each is plain Markdown: {{placeholders}} are
// filled in when a contract is sent, and lines ending in a JSON config in backticks are fields a
// signer fills in (see contract.ts). {{business_name}} fills itself from Settings.
export type Sample = Readonly<{ key: string; title: string; markdown: string }>;

const nda = `This agreement is between **{{business_name}}** and **{{counterparty}}**, so that each can share confidential information with the other for this purpose: {{purpose}}.

## 1. Confidential information

Confidential information is anything either party shares that is marked confidential, or that a reasonable person would understand to be confidential. It includes business plans, designs, customer lists, pricing and source code.

It does not include information that is already public, that the receiving party already knew, or that it develops on its own without using the other party's information.

## 2. What each party agrees to

- Use the other party's confidential information only for the purpose above.
- Share it only with employees and advisors who need it and who are bound to keep it confidential.
- Protect it with at least the care it uses for its own confidential information.
- Return or destroy it when asked.

## 3. How long this lasts

This agreement starts when both parties have signed and lasts for **two years**. The duty to keep information confidential continues for two years after it ends.

## 4. General

Nothing in this agreement transfers ownership of any information or intellectual property. It is governed by the laws of the State of New York.

## Your details

Job title \`{"line_type": "text-input", "input_type": "every_signer", "signer_field_id": "job_title", "placeholder_text": "Director"}\`
`;

const contractor = `This agreement is between **{{business_name}}** (the client) and **{{contractor}}** (the contractor).

## 1. The services

The contractor will provide these services: {{services}}

Work starts on {{start_date}} and continues until the services are complete, unless either party ends this agreement under clause 5.

## 2. Payment

The client will pay **{{rate}}** plus sales tax, if any. The contractor invoices at the frequency chosen below, and the client pays each invoice within 20 days.

Invoice frequency \`{"line_type": "select-input", "input_type": "only_second_signer", "signer_field_id": "invoice_frequency", "select_values": "Weekly\\nEvery two weeks\\nMonthly"}\`

Business name on your invoices \`{"line_type": "text-input", "input_type": "only_second_signer", "signer_field_id": "invoice_business_name", "input_required": "no", "placeholder_text": "Leave empty if you invoice in your own name"}\`

How you would like to be paid \`{"line_type": "select-input", "input_type": "only_second_signer", "signer_field_id": "payment_method", "select_values": "ACH bank transfer\\nCheck"}\`

## 3. Independent contractor

The contractor is not an employee. They decide how the work is done, supply their own equipment, and are responsible for their own taxes, including self-employment tax, and insurance.

## 4. Intellectual property

Everything the contractor makes for the client under this agreement belongs to the client once it has been paid for. The contractor keeps the tools, know-how and code they had before.

## 5. Ending this agreement

Either party can end this agreement with **two weeks' written notice**. The client pays for work done up to the end date.

## 6. General

This agreement is governed by the laws of the State of New York.

I have read this agreement and have had the chance to get advice on it \`{"line_type": "checkbox", "input_type": "only_second_signer", "signer_field_id": "read_and_understood", "input_required": "yes"}\`
`;

const offer = `Dear {{candidate}},

We are delighted to offer you the role of **{{role}}** at {{business_name}}. This letter sets out the main terms. Your full employment agreement comes with it.

## The role

- **Start date:** {{start_date}}
- **Reporting to:** {{manager}}
- **Hours:** 40 hours a week, Monday through Friday
- **Place of work:** our office, with flexibility to work from home

## Pay and benefits

- **Salary:** {{salary}} a year, paid every two weeks by direct deposit
- **Time off:** three weeks' paid vacation a year, plus paid holidays
- **401(k):** we match your contributions up to 4% of your salary

## Introductory period and at-will employment

The first 90 days are an introductory period. Your employment is at will, which means either you or we may end it at any time, with or without cause or notice.

## Accepting this offer

Sign below to accept. This offer is open for 10 days.

401(k) contribution \`{"line_type": "select-input", "input_type": "only_second_signer", "signer_field_id": "retirement_contribution", "select_values": "4%\\n6%\\n8%\\n10%\\nNot now"}\`

Date you can start \`{"line_type": "date", "input_type": "only_second_signer", "signer_field_id": "confirmed_start"}\`
`;

export const SAMPLES: readonly Sample[] = [
  { key: "nda", title: "Mutual non-disclosure agreement", markdown: nda },
  { key: "contractor", title: "Contractor agreement", markdown: contractor },
  { key: "offer", title: "Offer letter", markdown: offer },
];

export const sampleByKey = (key: string) => SAMPLES.find((s) => s.key === key);
