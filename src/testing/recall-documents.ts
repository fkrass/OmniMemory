/**
 * Invented documents and questions for the recall check. Each question has words from the passage
 * that answers it.
 */

export interface DocumentEntry {
  title: string;
  project: string;
  about: string;
  text: string;
  /** The question, and a part of the passage that answers it. */
  questions: Array<[question: string, answer: string]>;
}

export const DOCUMENTS: DocumentEntry[] = [
  {
    title: 'Booking study, final report',
    project: 'Clinic website',
    about: 'Results of a six-week study on why visitors book or leave, with recommendations',
    text: `# Background

The clinic website has about 9,000 visitors a month, but only few of them book a first visit. The team wanted to know where people leave and what would help them decide. Three clinics took part: North, Harbour and Old Town. The study ran for six weeks in spring, outside of the school holidays, because families behave differently then.

We combined three sources: recordings of 412 visits to the site, a short survey after booking, and 18 phone interviews with people who had started a booking and stopped. Interviews took about twenty minutes and were done by two members of the support team, who were trained for this by an outside researcher.

# Who books

Most first visits are booked by a parent for a child between eight and fourteen. In two out of three families, both parents take part in the decision, but one of them does the research alone and later sends a link to the other. That link is almost always opened on a phone. Adults who book for themselves compare more providers and take about three weeks longer.

Parents rarely decide during the working week. Bookings peak on Sundays between seven and nine in the evening, when the children are in bed. The support line is closed at that time, so questions stay open until Monday, and a part of these families never comes back.

# Where people leave

The largest loss is on the page that asks for the insurance number. Most people do not have it at hand, and the form does not say that it can be added later. Of all visitors who reach this page, 41 percent leave it without going on. Several people in the interviews had looked for the card, been interrupted, and forgotten about it.

The second loss is the calendar. It opens on the current week, which is usually full, so that visitors believe that there are no free appointments at all. Only one in five moves to the next week.

# What people said about cost

Nearly everyone in the interviews mentioned money before anything else. They did not mind the amount as much as not knowing it. "From 1,900" was understood as a trick, while a table with three typical cases was called honest. People who had seen this table asked fewer questions on the phone and cancelled less often.

# Recommendations

Make the insurance number optional and ask for it in the reminder message. Open the calendar on the first day with a free appointment. Show the table with typical cases on the start page. Keep the support line open on Sunday evenings for a trial period of two months, and measure whether the number of abandoned bookings goes down.`,
    questions: [
      ['when do families usually make up their mind', 'Bookings peak on Sundays'],
      ['why do visitors give up on the form', 'asks for the insurance number'],
      ['what is wrong with the calendar on the site', 'opens on the current week'],
      ['how do people feel about prices that start with "from"', 'understood as a trick'],
      ['how many interviews were there for the booking study', '18 phone interviews'],
      ['what should we change on the clinic website', 'Make the insurance number optional'],
    ],
  },
  {
    title: 'Supplier agreement with Halden Packaging',
    project: 'Warehouse',
    about: 'Contract for boxes and labels, with prices, delivery times and how to end it',
    text: `# 1. Subject

Halden Packaging delivers folding boxes, shipping labels and filling paper to the warehouse in Lund. The exact sizes are listed in the annex. Changes to the list are only valid if both sides have confirmed them in writing.

# 2. Orders and delivery

Orders are placed through the supplier's portal before noon. Standard sizes arrive within four working days, printed boxes within fifteen. If a delivery is more than three working days late, the buyer can reduce the invoice by two percent for each further day, up to ten percent in total. The supplier has to report a shortage of paper or board as soon as it is known.

# 3. Prices

Prices are fixed for the first twelve months. After that, the supplier can adjust them once a year, by no more than the change of the national index for paper and board. An order above 20,000 pieces gets a discount of six percent. Pallets are charged at 11 euros each and refunded when they are returned undamaged.

# 4. Payment

Invoices are due within 45 days. For payment within ten days, the buyer can deduct one and a half percent. Invoices have to name the order number, otherwise the time only starts when a corrected invoice has arrived.

# 5. Quality

The buyer checks deliveries within five working days and reports visible damage with photos. Boxes have to carry at least 25 kilograms. If more than two percent of a delivery is faulty, the supplier replaces the whole lot at its own cost, including transport.

# 6. Term and termination

The agreement starts on 1 February and runs for two years. It is extended by one year at a time, unless one side ends it in writing three months before. Both sides can end it at once for a serious reason, for example when the other side is insolvent or does not pay for more than sixty days.

# 7. Confidentiality

Neither side may tell others about prices, quantities or customers. This applies for three years after the end of the agreement. The law of Sweden applies, and disputes are settled by the court in Malmö.`,
    questions: [
      ['how do we get out of the contract with Halden', 'three months before'],
      ['what can we do when boxes come too late', 'reduce the invoice by two percent'],
      ['by when do we have to pay Halden', 'due within 45 days'],
      ['how much weight must the cartons hold', 'at least 25 kilograms'],
      ['is there a rebate for large quantities of packaging', 'discount of six percent'],
      ['which court is responsible for the Halden agreement', 'court in Malmö'],
    ],
  },
  {
    title: 'Incident review: checkout outage in May',
    project: 'Webshop',
    about: 'What happened when customers could not pay for 74 minutes, and what we changed',
    text: `# Summary

On 14 May, customers could not pay for 74 minutes. About 1,300 carts were affected, and roughly 420 of them were never completed. No payment data was lost and nobody was charged twice.

# Timeline

At 18:02 a routine update of the payment service was released. At 18:09 the first customers saw an empty page after pressing "Pay". The alarm for failed payments did not ring, because it only counts errors that the bank reports, and these requests never reached the bank. At 18:31 a customer wrote to support, and at 18:44 the engineer on duty was called. At 19:16 the previous version was running again.

# Cause

The new version needed a setting that existed on the test system but not in production. Without it, the service started normally and only failed when the first request came in. The check after the release only looked at whether the service was running.

It took long to find this, because the error message only said "undefined". Two people first suspected the bank, since there had been a problem there the week before.

# What went well

Going back to the older version took only four minutes once the decision was made. Support answered every customer within an hour and offered free shipping, which 180 people used later.

# What we changed

Services now refuse to start when a setting is missing. After each release, a robot buys a test product and cancels it. There is a new alarm that compares the number of payments with the same time of the previous week. Releases after 16:00 need a second person who stays available for two hours.`,
    questions: [
      ['why did nobody notice that payments failed', 'only counts errors that the bank reports'],
      [
        'what was the reason for the outage of the payment service',
        'needed a setting that existed',
      ],
      ['are we allowed to release in the evening', 'Releases after 16:00'],
      ['how many orders did we lose during the outage', '420 of them were never completed'],
      ['how did we make up for it with affected customers', 'offered free shipping'],
    ],
  },
  {
    title: 'Workshop notes: brand voice',
    project: 'Rebranding',
    about: 'How the company wants to sound, with examples and words to avoid',
    text: `Participants: Ines, Tomás, Aiko and two people from the agency. Held on two mornings in the small studio.

We started with ten texts from the last year and marked every sentence that could have come from a competitor. That was more than half. The group agreed that the texts are correct but could be from anyone, and that they talk more about the company than about the reader.

Three words describe how we want to sound: calm, precise, warm. Calm means that we do not use exclamation marks and do not create pressure with countdowns. Precise means that we give a number or an example instead of an adjective. Warm means that we write as one person to another, and admit when something is difficult.

Words we no longer use: revolutionary, seamless, passionate, solution, journey. Aiko pointed out that "journey" is on almost every page at the moment. Tomás will replace it by the end of the month.

There was a long discussion about humour. Most found that jokes work in social media, but not in anything that has to do with health or money. In mails about payments or complaints, humour is not allowed at all.

For translations, the agency suggested not to translate slogans word by word. Each language gets a native writer, who receives the idea and the feeling, not the sentence. Japanese and German need more room, so buttons should have space for about a third more characters.`,
    questions: [
      ['which words should we avoid in our texts', 'Words we no longer use'],
      ['can we be funny in an email about an unpaid bill', 'discussion about humour'],
      ['how should slogans be brought into other languages', 'native writer'],
      ['what tone of voice did the team agree on', 'calm, precise, warm'],
    ],
  },
  {
    title: 'Einarbeitungsplan Lager',
    project: 'Warehouse',
    about: 'Plan für die ersten vier Wochen neuer Mitarbeiter im Lager',
    text: `# Erste Woche

Neue Mitarbeiter beginnen montags um acht Uhr und bekommen am Empfang ihren Ausweis und Sicherheitsschuhe. Die ersten beiden Tage begleiten sie eine erfahrene Kollegin beim Kommissionieren. Am Mittwoch findet die Einweisung in den Brandschutz statt, sie dauert ungefähr zwei Stunden und ist Pflicht. Niemand darf vorher allein in die Halle mit den Hochregalen.

# Zweite Woche

In der zweiten Woche packen die Neuen selbst, aber jede zehnte Sendung wird geprüft. Bei mehr als drei Fehlern am Tag gibt es am nächsten Morgen ein kurzes Gespräch, ohne Vorwürfe. Meistens liegt es an ähnlichen Artikelnummern, deshalb üben wir das Scannen noch einmal gemeinsam.

# Dritte und vierte Woche

Wer einen Staplerschein hat, fährt in der dritten Woche unter Aufsicht. Für alle anderen übernimmt die Firma die Kosten des Kurses, wenn sie mindestens ein Jahr bleiben. Am Ende der vierten Woche spricht die Schichtleitung mit jedem über den Einsatz: Früh- oder Spätschicht, Warenannahme oder Versand.

# Urlaub und Krankheit

Urlaub wird mindestens drei Wochen vorher eingetragen, im Dezember ist er nur in Ausnahmen möglich. Wer krank ist, meldet sich vor sieben Uhr telefonisch bei der Schichtleitung. Ab dem dritten Tag wird eine Bescheinigung gebraucht.`,
    questions: [
      ['Wer bezahlt den Kurs für den Gabelstapler?', 'übernimmt die Firma die Kosten'],
      ['Was muss ich tun, wenn ich nicht zur Arbeit kommen kann?', 'meldet sich vor sieben Uhr'],
      ['can warehouse staff take vacation at Christmas', 'im Dezember ist er nur'],
      ['what happens when a new packer makes mistakes', 'jede zehnte Sendung wird geprüft'],
    ],
  },
  {
    title: '上海门店选址报告',
    project: 'Shanghai store',
    about: '比较三个候选地点的客流、租金和风险',
    text: `# 候选地点

我们比较了三个地点：静安寺地铁站旁的商场一楼、徐汇滨江的独立小楼，以及浦东的一家社区购物中心。每个地点都在工作日和周末各观察了两天，记录了经过的人数和进店的比例。

# 客流

静安寺的客流最大，周末每小时约有两千四百人经过，但是大多数人只是换乘，很少停下来。社区购物中心的人数只有它的四分之一，可是带孩子的家庭占一半以上，而且平均停留四十分钟。徐汇滨江在晴天很受欢迎，下雨时几乎没有人。

# 租金和合同

静安寺的租金是每月每平方米一千八百元，合同至少五年，中途退租要赔六个月的租金。社区购物中心的租金便宜三分之二，前三个月免租，并且可以在两年后退出。

# 建议

我们建议先在社区购物中心开第一家店，因为目标客户就在那里，风险也比较小。如果一年内达到收支平衡，再考虑在市中心开旗舰店。`,
    questions: [
      ['第一家店应该开在哪里', '先在社区购物中心开第一家店'],
      ['提前结束租约要付多少钱', '赔六个月的租金'],
      ['how busy is the location at the metro station', '静安寺的客流最大'],
    ],
  },
];
