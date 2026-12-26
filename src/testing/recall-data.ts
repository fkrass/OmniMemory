/**
 * Invented facts and questions for the recall check. Questions avoid the words of the fact they
 * are about where possible, so that only a search by meaning can find it.
 */

export type Fact = [entity: string, relationship: string, value: string];

export interface Entry {
  fact: Fact;
  questions: string[];
}

export const ENGLISH: Entry[] = [
  { fact: ['User', 'prefers', 'brief answers'], questions: ['how long should replies be'] },
  { fact: ['User', 'lives_in', 'Toronto'], questions: ['which city is home'] },
  { fact: ['User', 'allergic_to', 'peanuts'], questions: ['what food should be avoided'] },
  {
    fact: ['Project Atlas', 'uses', 'PostgreSQL 16'],
    questions: ['which database does Atlas use'],
  },
  { fact: ['User', 'drives', 'a red Mazda'], questions: ['what car'] },
  { fact: ['Team', 'meets_on', 'Tuesday mornings at 9'], questions: ['when is the team meeting'] },
  { fact: ['User', 'works_on', 'a bicycle repair shop'], questions: [] },
  { fact: ['User', 'likes', 'jazz music'], questions: ['favourite songs'] },
  { fact: ['Company', 'sells', 'garden furniture'], questions: [] },
  { fact: ['User', 'reads', 'science fiction'], questions: ['what novels'] },
  { fact: ['User', 'married_to', 'Alex'], questions: ['who is the spouse'] },
  { fact: ['Project Atlas', 'deadline', '15 March'], questions: ['when is Atlas due'] },
  { fact: ['Project Orion', 'owner', 'Priya'], questions: ['who runs Orion'] },
  { fact: ['Project Orion', 'deployed_on', 'Fly.io'], questions: ['where is Orion hosted'] },
  { fact: ['User', 'drinks', 'oat milk flat white'], questions: ['coffee order'] },
  { fact: ['User', 'born_in', 'Helsinki'], questions: ['place of birth'] },
  { fact: ['User', 'dislikes', 'long meetings'], questions: ['what annoys the user'] },
  { fact: ['Team', 'chat_tool', 'Slack'], questions: ['how does the team message each other'] },
  { fact: ['Invoice INV-2041', 'status', 'unpaid'], questions: ['INV-2041'] },
  {
    fact: ['Server web-03', 'ip_address', '10.0.4.17'],
    questions: ['web-03 address', '10.0.4.17'],
  },
  { fact: ['User', 'plays', 'tennis on Sundays'], questions: ['weekend sport'] },
  { fact: ['User', 'editor', 'Neovim'], questions: ['which code editor'] },
  { fact: ['User', 'timezone', 'UTC-5'], questions: ['local time offset'] },
  { fact: ['Project Atlas', 'language', 'TypeScript'], questions: ['what is Atlas written in'] },
  { fact: ['User', 'phone', 'Pixel 9'], questions: ['which smartphone'] },
  {
    fact: ['Client Borealis', 'contact', 'Mina Osei'],
    questions: ['Borealis contact person', 'Mina Osei'],
  },
  {
    fact: ['Client Borealis', 'contract_ends', '2027-06-30'],
    questions: ['when does the Borealis agreement expire'],
  },
  { fact: ['User', 'learning', 'Portuguese'], questions: ['foreign language study'] },
  { fact: ['Dog', 'name', 'Biscuit'], questions: ['pet name'] },
  { fact: ['Office', 'wifi_name', 'Fjord-5G'], questions: ['Fjord-5G'] },
  {
    fact: ['Laura Finch', 'lives_in', 'Bristol'],
    questions: ['which city is home for Laura Finch'],
  },
  {
    fact: ['Laura Finch', 'allergic_to', 'penicillin'],
    questions: ['medicine Laura Finch must avoid'],
  },
  {
    fact: ['Laura Finch', 'drives', 'an old Volvo'],
    questions: ['what car does Laura Finch have'],
  },
  { fact: ['Laura Finch', 'married_to', 'Oscar'], questions: ['spouse of Laura Finch'] },
  {
    fact: ['Laura Finch', 'prefers', 'email over calls'],
    questions: ['how should I reach Laura Finch'],
  },
  {
    fact: ['Laura Finch', 'plays', 'the cello'],
    questions: ['which instrument does Laura Finch practise'],
  },
  {
    fact: ['Laura Finch', 'reads', 'historical biographies'],
    questions: ['books Laura Finch enjoys'],
  },
  { fact: ['Laura Finch', 'born_in', 'Cape Town'], questions: ['birthplace of Laura Finch'] },
  {
    fact: ['Laura Finch', 'dislikes', 'open-plan offices'],
    questions: ['what annoys Laura Finch'],
  },
  {
    fact: ['Laura Finch', 'learning', 'sign language'],
    questions: ['what skill is Laura Finch studying'],
  },
  { fact: ['Laura Finch', 'works_as', 'a veterinarian'], questions: ['profession of Laura Finch'] },
  {
    fact: ['Laura Finch', 'eats', 'only vegetarian food'],
    questions: ['can Laura Finch have steak'],
  },
  {
    fact: ['Project Heron', 'database', 'MongoDB'],
    questions: ['where does Heron store its data'],
  },
  { fact: ['Project Heron', 'lead', 'Dmitri Volkov'], questions: ['who is in charge of Heron'] },
  { fact: ['Project Heron', 'launch', '2 February'], questions: ['when does Heron go live'] },
  { fact: ['Project Heron', 'budget', '40,000 dollars'], questions: ['how much can Heron spend'] },
  {
    fact: ['Project Heron', 'hosted_on', 'Hetzner'],
    questions: ['which provider runs the Heron servers'],
  },
  {
    fact: ['Project Heron', 'blocked_by', 'missing security review'],
    questions: ['why is Heron stuck'],
  },
  {
    fact: ['Project Heron', 'repository', 'heron-core on GitLab'],
    questions: ['where is the Heron source code'],
  },
  {
    fact: ['Client Juniper', 'renewal', 'August 2027'],
    questions: ['when does the Juniper agreement run out'],
  },
  {
    fact: ['Client Juniper', 'billing', 'quarterly'],
    questions: ['how often is Juniper invoiced'],
  },
  {
    fact: ['Client Juniper', 'industry', 'renewable energy'],
    questions: ['what business is Juniper in'],
  },
  {
    fact: ['Client Juniper', 'account_manager', 'Beatriz Costa'],
    questions: ['who looks after Juniper'],
  },
  {
    fact: ['Client Juniper', 'complaint', 'slow support replies'],
    questions: ['what is Juniper unhappy about'],
  },
  { fact: ['Parrot', 'name', 'Captain'], questions: ['what is the bird called'] },
  {
    fact: ['Garage', 'door_code_kept_in', 'the blue notebook'],
    questions: ['where can I find the number to open the garage'],
  },
  {
    fact: ['Kitchen', 'renovation_ends', 'in October'],
    questions: ['when will the cooking area be finished'],
  },
  { fact: ['Backup', 'runs', 'every night at 2'], questions: ['when are copies of the data made'] },
  {
    fact: ['Newsletter', 'sent_on', 'the first Monday of the month'],
    questions: ['when do subscribers get their mail'],
  },
  {
    fact: ['Printer', 'location', 'third floor next to the lift'],
    questions: ['where can I print something'],
  },
];

export const GERMAN: Entry[] = [
  {
    fact: ['Stefan Winter', 'ist allergisch gegen', 'Haselnüsse'],
    questions: ['Welches Lebensmittel muss Stefan Winter meiden?'],
  },
  {
    fact: ['Stefan Winter', 'wohnt in', 'Leipzig'],
    questions: ['In welcher Stadt ist Stefan Winter zu Hause?'],
  },
  {
    fact: ['Stefan Winter', 'fährt', 'einen blauen Skoda'],
    questions: ['Welches Auto hat Stefan Winter?'],
  },
  {
    fact: ['Stefan Winter', 'ist verheiratet mit', 'Katharina'],
    questions: ['Wie heißt die Ehefrau von Stefan Winter?'],
  },
  {
    fact: ['Stefan Winter', 'bevorzugt', 'kurze Antworten ohne Einleitung'],
    questions: ['Wie ausführlich soll man Stefan Winter schreiben?'],
  },
  {
    fact: ['Mannschaft', 'trifft sich', 'donnerstags um 14 Uhr'],
    questions: ['Wann ist die wöchentliche Besprechung?'],
  },
  {
    fact: ['Projekt Falke', 'Abgabetermin', '30. September'],
    questions: ['Bis wann muss Falke fertig sein?'],
  },
  {
    fact: ['Projekt Falke', 'Leiterin', 'Sabine Vogt'],
    questions: ['Wer ist für Falke verantwortlich?'],
  },
  {
    fact: ['Projekt Falke', 'Datenbank', 'MariaDB'],
    questions: ['Wo speichert Falke seine Daten?'],
  },
  {
    fact: ['Kunde Nordlicht', 'Vertrag endet', 'am 31. Januar 2028'],
    questions: ['Wann läuft die Vereinbarung mit Nordlicht aus?'],
  },
  {
    fact: ['Kunde Nordlicht', 'Ansprechpartner', 'Herr Brandt'],
    questions: ['Wen rufe ich bei Nordlicht an?'],
  },
  {
    fact: ['Stefan Winter', 'trinkt morgens', 'schwarzen Tee mit Zitrone'],
    questions: ['Welches Getränk mag Stefan Winter zum Frühstück?'],
  },
  {
    fact: ['Stefan Winter', 'spielt', 'Handball im Verein'],
    questions: ['Welchen Sport treibt Stefan Winter?'],
  },
  {
    fact: ['Stefan Winter', 'lernt', 'Japanisch'],
    questions: ['Welche Fremdsprache übt Stefan Winter gerade?'],
  },
  { fact: ['Hund', 'heißt', 'Krümel'], questions: ['Name des Haustiers?'] },
  {
    fact: ['Stefan Winter', 'hasst', 'unangekündigte Anrufe'],
    questions: ['Was nervt Stefan Winter?'],
  },
  {
    fact: ['Büro', 'Türcode liegt', 'beim Empfang im Erdgeschoss'],
    questions: ['Wo bekomme ich die Zugangszahl für den Eingang?'],
  },
  {
    fact: ['Stefan Winter', 'liest gern', 'Kriminalromane'],
    questions: ['Welche Bücher mag Stefan Winter?'],
  },
  {
    fact: ['Firma', 'verkauft', 'Fahrradhelme'],
    questions: ['Womit verdient das Unternehmen Geld?'],
  },
  { fact: ['Stefan Winter', 'geboren in', 'Graz'], questions: ['Woher stammt Stefan Winter?'] },
];

export const CHINESE: Entry[] = [
  { fact: ['赵明', '对什么过敏', '虾和螃蟹'], questions: ['赵明不能吃哪些海鲜？'] },
  { fact: ['赵明', '居住在', '杭州'], questions: ['赵明的家在哪个城市？'] },
  { fact: ['赵明', '开的车是', '白色比亚迪'], questions: ['赵明有什么汽车？'] },
  { fact: ['赵明', '的妻子是', '林晓梅'], questions: ['赵明的太太叫什么名字？'] },
  { fact: ['赵明', '喜欢', '简短直接的回答'], questions: ['回复赵明应该写多长？'] },
  { fact: ['团队', '例会时间', '每周三下午三点'], questions: ['大家什么时候开会？'] },
  { fact: ['青龙项目', '截止日期', '十一月二十日'], questions: ['青龙什么时候必须完成？'] },
  { fact: ['青龙项目', '负责人', '陈志强'], questions: ['谁在管理青龙？'] },
  { fact: ['青龙项目', '使用的数据库', '达梦数据库'], questions: ['青龙的数据存在哪里？'] },
  { fact: ['海星客户', '合同到期', '2028年3月底'], questions: ['和海星的协议什么时候结束？'] },
  { fact: ['海星客户', '联系人', '周小姐'], questions: ['海星那边该找谁？'] },
  { fact: ['赵明', '早上喝', '豆浆'], questions: ['赵明早餐的饮料是什么？'] },
  { fact: ['赵明', '周末打', '羽毛球'], questions: ['赵明做什么运动？'] },
  { fact: ['赵明', '正在学', '法语'], questions: ['赵明在练习哪门外语？'] },
  { fact: ['小猫', '名字叫', '团子'], questions: ['宠物怎么称呼？'] },
  { fact: ['赵明', '讨厌', '加班和长会议'], questions: ['什么事让赵明心烦？'] },
  { fact: ['办公室', '门禁卡放在', '前台抽屉里'], questions: ['进门用的卡在哪儿拿？'] },
  { fact: ['赵明', '爱看', '武侠小说'], questions: ['赵明喜欢哪类书？'] },
  { fact: ['公司', '主要销售', '登山背包'], questions: ['这家企业靠什么赚钱？'] },
  { fact: ['赵明', '出生于', '成都'], questions: ['赵明的老家在哪里？'] },
];

/** The question is in another language than the fact. */
export const CROSS_LANGUAGE: Entry[] = [
  {
    fact: ['Stefan Winter', 'ist allergisch gegen', 'Haselnüsse'],
    questions: ['which food must Stefan Winter avoid'],
  },
  {
    fact: ['Stefan Winter', 'wohnt in', 'Leipzig'],
    questions: ['which city is home for Stefan Winter'],
  },
  {
    fact: ['Stefan Winter', 'fährt', 'einen blauen Skoda'],
    questions: ['what car does Stefan Winter have'],
  },
  {
    fact: ['Stefan Winter', 'ist verheiratet mit', 'Katharina'],
    questions: ["name of Stefan Winter's wife"],
  },
  {
    fact: ['Stefan Winter', 'bevorzugt', 'kurze Antworten ohne Einleitung'],
    questions: ['how long should replies to Stefan Winter be'],
  },
  {
    fact: ['Mannschaft', 'trifft sich', 'donnerstags um 14 Uhr'],
    questions: ['when is the Mannschaft weekly meeting'],
  },
  { fact: ['Projekt Falke', 'Abgabetermin', '30. September'], questions: ['when is Falke due'] },
  { fact: ['Projekt Falke', 'Leiterin', 'Sabine Vogt'], questions: ['who is in charge of Falke'] },
  {
    fact: ['Projekt Falke', 'Datenbank', 'MariaDB'],
    questions: ['where does Falke store its data'],
  },
  {
    fact: ['Kunde Nordlicht', 'Vertrag endet', 'am 31. Januar 2028'],
    questions: ['when does the Nordlicht agreement expire'],
  },
  {
    fact: ['Kunde Nordlicht', 'Ansprechpartner', 'Herr Brandt'],
    questions: ['who should I call at Nordlicht'],
  },
  {
    fact: ['Stefan Winter', 'trinkt morgens', 'schwarzen Tee mit Zitrone'],
    questions: ['breakfast drink'],
  },
  {
    fact: ['Stefan Winter', 'spielt', 'Handball im Verein'],
    questions: ['which sport does Stefan Winter do'],
  },
  {
    fact: ['Stefan Winter', 'lernt', 'Japanisch'],
    questions: ['foreign language Stefan Winter is studying'],
  },
  { fact: ['Hund', 'heißt', 'Krümel'], questions: ['what is the German pet called'] },
  {
    fact: ['Stefan Winter', 'hasst', 'unangekündigte Anrufe'],
    questions: ['what annoys Stefan Winter'],
  },
  {
    fact: ['Büro', 'Türcode liegt', 'beim Empfang im Erdgeschoss'],
    questions: ['where do I get the entry code for the door'],
  },
  {
    fact: ['Stefan Winter', 'liest gern', 'Kriminalromane'],
    questions: ['which books does Stefan Winter enjoy'],
  },
  {
    fact: ['Firma', 'verkauft', 'Fahrradhelme'],
    questions: ['what does the Firma make money with'],
  },
  { fact: ['Stefan Winter', 'geboren in', 'Graz'], questions: ['birthplace of Stefan Winter'] },
  { fact: ['赵明', '对什么过敏', '虾和螃蟹'], questions: ['which food must Zhao Ming avoid'] },
  { fact: ['赵明', '居住在', '杭州'], questions: ['which city is home for Zhao Ming'] },
  { fact: ['赵明', '开的车是', '白色比亚迪'], questions: ['what car does Zhao Ming have'] },
  { fact: ['赵明', '的妻子是', '林晓梅'], questions: ["name of Zhao Ming's wife"] },
  {
    fact: ['赵明', '喜欢', '简短直接的回答'],
    questions: ['how long should replies to Zhao Ming be'],
  },
  { fact: ['团队', '例会时间', '每周三下午三点'], questions: ['when is the 团队 weekly meeting'] },
  {
    fact: ['青龙项目', '截止日期', '十一月二十日'],
    questions: ['deadline in November of the Azure Dragon project'],
  },
  { fact: ['青龙项目', '负责人', '陈志强'], questions: ['who manages the Azure Dragon project'] },
  {
    fact: ['青龙项目', '使用的数据库', '达梦数据库'],
    questions: ['where does the Azure Dragon project store data'],
  },
  {
    fact: ['海星客户', '合同到期', '2028年3月底'],
    questions: ['when does the Starfish client agreement expire'],
  },
  { fact: ['海星客户', '联系人', '周小姐'], questions: ['who to contact at the Starfish client'] },
  { fact: ['赵明', '早上喝', '豆浆'], questions: ['what does Zhao Ming drink at breakfast'] },
  { fact: ['赵明', '周末打', '羽毛球'], questions: ['which sport does Zhao Ming play'] },
  { fact: ['赵明', '正在学', '法语'], questions: ['foreign language Zhao Ming is studying'] },
  { fact: ['小猫', '名字叫', '团子'], questions: ['what is the kitten called'] },
  { fact: ['赵明', '讨厌', '加班和长会议'], questions: ['what annoys Zhao Ming'] },
  {
    fact: ['办公室', '门禁卡放在', '前台抽屉里'],
    questions: ['where is the office access card kept'],
  },
  { fact: ['赵明', '爱看', '武侠小说'], questions: ['which books does Zhao Ming enjoy'] },
  {
    fact: ['公司', '主要销售', '登山背包'],
    questions: ['what outdoor product does the business sell'],
  },
  { fact: ['赵明', '出生于', '成都'], questions: ['birthplace of Zhao Ming'] },
  {
    fact: ['User', 'drives', 'a red Mazda'],
    questions: ['Welches Auto hat der Benutzer?', '用户开什么车？'],
  },
  {
    fact: ['User', 'allergic_to', 'peanuts'],
    questions: ['Was darf der Benutzer nicht essen?', '用户不能吃什么？'],
  },
  {
    fact: ['User', 'married_to', 'Alex'],
    questions: ['Mit wem ist der Benutzer verheiratet?', '用户的配偶是谁？'],
  },
  {
    fact: ['Project Orion', 'deployed_on', 'Fly.io'],
    questions: ['Wo ist Orion gehostet?', 'Orion部署在哪里？'],
  },
  {
    fact: ['Project Atlas', 'deadline', '15 March'],
    questions: ['Wann ist Atlas fällig?', 'Atlas什么时候截止？'],
  },
  {
    fact: ['User', 'born_in', 'Helsinki'],
    questions: ['Wo wurde der Benutzer geboren?', '用户在哪里出生？'],
  },
  {
    fact: ['User', 'likes', 'jazz music'],
    questions: ['Welche Musik mag der Benutzer?', '用户喜欢什么音乐？'],
  },
  {
    fact: ['Client Borealis', 'contact', 'Mina Osei'],
    questions: ['Wer ist der Kontakt bei Borealis?', 'Borealis的联系人是谁？'],
  },
  {
    fact: ['User', 'drinks', 'oat milk flat white'],
    questions: ['Welchen Kaffee bestellt der Benutzer?', '用户点什么咖啡？'],
  },
  {
    fact: ['User', 'lives_in', 'Toronto'],
    questions: ['In welcher Stadt lebt der Benutzer?', '用户住在哪个城市？'],
  },
  {
    fact: ['User', 'learning', 'Portuguese'],
    questions: ['Welche Sprache lernt der Benutzer?', '用户在学什么语言？'],
  },
  { fact: ['Dog', 'name', 'Biscuit'], questions: ['Wie heißt der Hund?', '狗叫什么名字？'] },
  {
    fact: ['User', 'phone', 'Pixel 9'],
    questions: ['Welches Handy benutzt der Benutzer?', '用户用什么手机？'],
  },
  {
    fact: ['Team', 'meets_on', 'Tuesday mornings at 9'],
    questions: ['Wann trifft sich das Team?', '团队什么时候开会？'],
  },
  {
    fact: ['User', 'prefers', 'brief answers'],
    questions: ['Wie lang sollen Antworten an den Benutzer sein?', '给用户的回答应该多长？'],
  },
];

/** Facts that link others, so that some questions need two facts. */
export const LINKS: Fact[] = [
  ['User', 'works_on', 'Project Atlas'],
  ['User', 'employer', 'Company'],
  ['Project Orion', 'depends_on', 'Project Atlas'],
  ['Project Atlas', 'sponsor', 'Client Borealis'],
  ['Priya', 'reports_to', 'Mina Osei'],
];

/** Each question needs both facts. */
export const TWO_STEP: Array<{ question: string; needs: [Fact, Fact] }> = [
  {
    question: 'which database does the project the user works on use',
    needs: [
      ['User', 'works_on', 'Project Atlas'],
      ['Project Atlas', 'uses', 'PostgreSQL 16'],
    ],
  },
  {
    question: 'who is the contact at the sponsor of Atlas',
    needs: [
      ['Project Atlas', 'sponsor', 'Client Borealis'],
      ['Client Borealis', 'contact', 'Mina Osei'],
    ],
  },
  {
    question: 'what does the employer of the user sell',
    needs: [
      ['User', 'employer', 'Company'],
      ['Company', 'sells', 'garden furniture'],
    ],
  },
  {
    question: 'who owns the project that depends on Atlas',
    needs: [
      ['Project Orion', 'depends_on', 'Project Atlas'],
      ['Project Orion', 'owner', 'Priya'],
    ],
  },
  {
    question: 'when does the contract of the Atlas sponsor end',
    needs: [
      ['Project Atlas', 'sponsor', 'Client Borealis'],
      ['Client Borealis', 'contract_ends', '2027-06-30'],
    ],
  },
  {
    question: 'who does the owner of Orion report to',
    needs: [
      ['Project Orion', 'owner', 'Priya'],
      ['Priya', 'reports_to', 'Mina Osei'],
    ],
  },
  {
    question: 'what language is used in the project Orion depends on',
    needs: [
      ['Project Orion', 'depends_on', 'Project Atlas'],
      ['Project Atlas', 'language', 'TypeScript'],
    ],
  },
  {
    question: 'when is the deadline of the project the user works on',
    needs: [
      ['User', 'works_on', 'Project Atlas'],
      ['Project Atlas', 'deadline', '15 March'],
    ],
  },
  {
    question: 'who does the user work for and what do they sell',
    needs: [
      ['User', 'employer', 'Company'],
      ['Company', 'sells', 'garden furniture'],
    ],
  },
  {
    question: 'who should I call at the client funding Atlas',
    needs: [
      ['Project Atlas', 'sponsor', 'Client Borealis'],
      ['Client Borealis', 'contact', 'Mina Osei'],
    ],
  },
  {
    question: 'who is the boss of the person running Orion',
    needs: [
      ['Project Orion', 'owner', 'Priya'],
      ['Priya', 'reports_to', 'Mina Osei'],
    ],
  },
  {
    question: 'what database does Orion rely on through its dependency',
    needs: [
      ['Project Orion', 'depends_on', 'Project Atlas'],
      ['Project Atlas', 'uses', 'PostgreSQL 16'],
    ],
  },
  {
    question: 'when does the agreement with the client behind Atlas expire',
    needs: [
      ['Project Atlas', 'sponsor', 'Client Borealis'],
      ['Client Borealis', 'contract_ends', '2027-06-30'],
    ],
  },
  {
    question: 'programming language of the thing the user is building',
    needs: [
      ['User', 'works_on', 'Project Atlas'],
      ['Project Atlas', 'language', 'TypeScript'],
    ],
  },
];

/** The second fact makes the first one outdated, mostly without repeating its relationship. */
export const UPDATES: Array<{ old: Fact; new: Fact }> = [
  { old: ['Nadia Brandt', 'lives_in', 'Lyon'], new: ['Nadia Brandt', 'relocated to', 'Porto'] },
  { old: ['Nadia Brandt', 'job', 'nurse'], new: ['Nadia Brandt', 'retrained as', 'a teacher'] },
  {
    old: ['Nadia Brandt', 'drives', 'a Fiat'],
    new: ['Nadia Brandt', 'sold the car for', 'a bike'],
  },
  { old: ['Nadia Brandt', 'pet', 'a hamster'], new: ['Nadia Brandt', 'adopted', 'two cats'] },
  { old: ['Nadia Brandt', 'prefers', 'phone calls'], new: ['Nadia Brandt', 'now wants', 'emails'] },
  { old: ['Nadia Brandt', 'gym day', 'Monday'], new: ['Nadia Brandt', 'trains on', 'Fridays'] },
  { old: ['Nadia Brandt', 'laptop', 'ThinkPad'], new: ['Nadia Brandt', 'computer', 'MacBook Air'] },
  { old: ['Nadia Brandt', 'hobby', 'chess'], new: ['Nadia Brandt', 'gave up chess for', 'judo'] },
  { old: ['Project Merlin', 'hosted_on', 'AWS'], new: ['Project Merlin', 'moved to', 'Hetzner'] },
  { old: ['Project Merlin', 'lead', 'Omar'], new: ['Project Merlin', 'new manager', 'Ingrid'] },
  {
    old: ['Project Merlin', 'launch', 'June'],
    new: ['Project Merlin', 'delayed until', 'October'],
  },
  {
    old: ['Project Merlin', 'status', 'planned'],
    new: ['Project Merlin', 'has been', 'cancelled'],
  },
  { old: ['Project Merlin', 'budget', '20k'], new: ['Project Merlin', 'may now spend', '35k'] },
  { old: ['Project Merlin', 'language', 'Go'], new: ['Project Merlin', 'rewritten in', 'Rust'] },
  {
    old: ['Nadia Brandt', 'wohnt in', 'Lyon'],
    new: ['Nadia Brandt', 'ist umgezogen nach', 'Porto'],
  },
  { old: ['李雷', '工作单位', '银行'], new: ['李雷', '跳槽到', '医院'] },
];

/** Work notes with one question for each part. */
export interface NoteEntry {
  note: {
    title: string;
    project: string;
    result: string;
    decisions: Array<{ what: string; why: string }>;
    open: string[];
    files: Array<{ path: string; about: string }>;
  };
  questions: { result: string; decision: string; open: string; file: string };
}

export const NOTES: NoteEntry[] = [
  {
    note: {
      title: 'New checkout page',
      project: 'Webshop',
      result: 'The checkout now has one step instead of three and is live for all customers',
      decisions: [{ what: 'Dropped guest accounts', why: 'they caused most support requests' }],
      open: ['Translate the error messages into French'],
      files: [{ path: 'design/checkout-v2.fig', about: 'final layout' }],
    },
    questions: {
      result: 'how many steps does buying in the webshop take now',
      decision: 'why can people no longer order without an account',
      open: 'what is left to do for the webshop',
      file: 'where is the layout of the payment page',
    },
  },
  {
    note: {
      title: 'Office move',
      project: 'Relocation',
      result: 'Signed the lease for the building on Harbour Street, starting in May',
      decisions: [{ what: 'Took the smaller floor', why: 'half the team works from home' }],
      open: ['Order desks and ask the landlord about bike parking'],
      files: [{ path: 'contracts/lease-harbour.pdf', about: 'signed rental agreement' }],
    },
    questions: {
      result: 'which building did we rent',
      decision: 'why did we not rent more space',
      open: 'which tasks for the relocation are not done yet',
      file: 'which document has the rental terms',
    },
  },
  {
    note: {
      title: 'Customer survey',
      project: 'Research',
      result: 'Asked 240 customers. Most want faster delivery, few care about packaging',
      decisions: [{ what: 'Skipped phone interviews', why: 'too slow for the board meeting' }],
      open: ['Ask customers who left why they cancelled'],
      files: [{ path: 'survey-results.xlsx', about: 'all answers' }],
    },
    questions: {
      result: 'what do our customers care about most',
      decision: 'why did we not call people for the survey',
      open: 'what should happen next in the research project',
      file: 'which spreadsheet holds the raw feedback',
    },
  },
  {
    note: {
      title: 'Backup of the photo archive',
      project: 'Home server',
      result: 'All family photos are copied to an external disk every night',
      decisions: [{ what: 'No cloud copy', why: 'the monthly price was too high' }],
      open: ['Test restoring a single folder'],
      files: [{ path: 'scripts/photo-backup.sh', about: 'nightly job' }],
    },
    questions: {
      result: 'are our pictures safe if the computer breaks',
      decision: 'why are the photos not stored online',
      open: 'what still needs testing on the home server',
      file: 'which script copies the pictures',
    },
  },
  {
    note: {
      title: 'Hiring a designer',
      project: 'Recruiting',
      result: 'Offer sent to Marta Lindqvist, who starts in September if she accepts',
      decisions: [{ what: 'Chose Marta over Jon', why: 'she has built design systems before' }],
      open: ['Prepare her laptop and first week plan'],
      files: [{ path: 'hiring/scorecards.docx', about: 'interview ratings' }],
    },
    questions: {
      result: 'who got the design job offer',
      decision: 'why was Jon not selected',
      open: 'what do we have to prepare before the new colleague arrives',
      file: 'where did we write down how the interviews went',
    },
  },
  {
    note: {
      title: 'Speeding up the search page',
      project: 'Library app',
      result: 'Search answers in 80 ms instead of 2 seconds after adding an index',
      decisions: [{ what: 'Did not add a cache', why: 'the index alone was fast enough' }],
      open: ['Check the speed on old phones'],
      files: [{ path: 'src/search/query.ts', about: 'new lookup code' }],
    },
    questions: {
      result: 'how fast is looking up a book now',
      decision: 'why is there no caching in the library app',
      open: 'what remains to be checked in the library app',
      file: 'which source file has the lookup code',
    },
  },
  {
    note: {
      title: 'Kitchen renovation plan',
      project: 'House',
      result: 'Quote from Bergmann accepted, work begins on 3 March and takes two weeks',
      decisions: [{ what: 'Kept the old floor tiles', why: 'replacing them costs 4,000 extra' }],
      open: ['Choose a colour for the cupboards'],
      files: [{ path: 'https://drive.example/quote-bergmann', about: 'accepted quote' }],
    },
    questions: {
      result: 'when do the builders come',
      decision: 'why are we not getting a new floor',
      open: 'what do we still have to pick for the house',
      file: 'where is the offer from the builders',
    },
  },
  {
    note: {
      title: 'Quarterly newsletter',
      project: 'Marketing',
      result: 'Sent to 5,200 subscribers, 41 percent opened it',
      decisions: [{ what: 'Removed the product section', why: 'nobody clicked on it' }],
      open: ['Write to people whose address bounced'],
      files: [{ path: 'newsletter/2026-q4.html', about: 'final version' }],
    },
    questions: {
      result: 'how many people read our last mailing',
      decision: 'why does the newsletter no longer show products',
      open: 'any follow-up left in marketing',
      file: 'where can I find the mailing we sent',
    },
  },
  {
    note: {
      title: 'Tax return',
      project: 'Finance',
      result: 'Submitted on 12 April, expected refund of 830 euros',
      decisions: [{ what: 'Did not deduct the home office', why: 'the room is also a guest room' }],
      open: ['Pay the accountant'],
      files: [{ path: 'tax/2025-return.pdf', about: 'submitted form' }],
    },
    questions: {
      result: 'how much money do we get back from the tax office',
      decision: 'why was the study not deducted',
      open: 'who do we still owe money in finance',
      file: 'where is the form we handed in to the tax office',
    },
  },
  {
    note: {
      title: 'Choosing a school',
      project: 'Family',
      result: 'Registered Emil at the Lindenschule for the coming year',
      decisions: [{ what: 'Decided against the private school', why: 'the way there is an hour' }],
      open: ['Buy a school bag before August'],
      files: [{ path: 'school/registration.pdf', about: 'confirmation letter' }],
    },
    questions: {
      result: 'which school will Emil attend',
      decision: 'what spoke against the private school',
      open: 'what do we need to buy for the family',
      file: 'where is the letter from the school',
    },
  },
];

/** Has nothing to do with any fact, so recall should return nothing. */
export const UNRELATED: Record<string, string[]> = {
  English: [
    'how do I boil an egg',
    'what is the capital of Australia',
    'explain quantum entanglement in simple terms',
    'write a haiku about autumn leaves',
    'how many moons does Jupiter have',
    'difference between a virus and a bacterium',
    'who won the football world cup in 1998',
    'how to remove red wine from a carpet',
    'what causes thunder',
    'convert 5 miles to kilometres',
    'recipe for banana bread',
    'how does photosynthesis work',
    'best way to fold a fitted sheet',
    'what does the word ephemeral mean',
    'how old is the universe',
    'why is the sky blue',
    'plot summary of Romeo and Juliet',
    'how to tie a bow tie',
    'square root of 1764',
    'how do vaccines work',
    'when did the Roman Empire fall',
    'how to grow tomatoes on a balcony',
    'fix a python IndentationError',
    'what is the tallest mountain in Africa',
    'how to write a regular expression for email addresses',
    'symptoms of a common cold',
    'how is glass made',
    'translate good morning into Italian',
    'what is inflation in economics',
    'how to change a flat bicycle tyre',
    'rules of chess castling',
    'why do cats purr',
    'how long to roast a chicken',
    'difference between TCP and UDP',
    'who painted the Mona Lisa',
    'how to calm a crying baby',
    'what is a black hole',
    'tips for falling asleep faster',
    'how do airplanes stay in the air',
    'history of the printing press',
  ],
  German: [
    'Wie kocht man Spargel?',
    'Was ist die Hauptstadt von Kanada?',
    'Erkläre mir die Relativitätstheorie',
    'Schreibe ein Gedicht über den Winter',
    'Wie viele Planeten hat das Sonnensystem?',
    'Was ist der Unterschied zwischen Wetter und Klima?',
    'Wer hat die Zauberflöte komponiert?',
    'Wie bekomme ich Kaffeeflecken aus einem Hemd?',
    'Warum ist das Meer salzig?',
    'Wie viel sind 20 Zoll in Zentimetern?',
    'Rezept für Kartoffelsalat',
    'Wie funktioniert ein Kühlschrank?',
    'Wann fiel die Berliner Mauer?',
    'Was bedeutet das Wort Zeitgeist?',
    'Wie schneidet man einen Apfelbaum?',
    'Warum werden Blätter im Herbst bunt?',
    'Worum geht es in Goethes Faust?',
    'Wie binde ich eine Krawatte?',
    'Was ist die Wurzel aus 144?',
    'Wie entsteht ein Regenbogen?',
    'Wie zentriere ich ein Element mit CSS?',
    'Welcher Fluss ist der längste der Welt?',
    'Was hilft gegen Schluckauf?',
    'Wie wird Käse hergestellt?',
    'Wer war der erste Mensch auf dem Mond?',
    'Wie berechnet man die Fläche eines Kreises?',
    'Was ist ein Schaltjahr?',
    'Wie lange brüten Amseln?',
    'Unterschied zwischen dass und das',
    'Wie funktioniert eine Wärmepumpe?',
    'Warum bekommt man Muskelkater?',
    'Wie macht man Seifenblasen selbst?',
    'Was sind Primzahlen?',
    'Welche Pilze sind giftig?',
    'Wie funktioniert die Bundestagswahl?',
    'Wie entkalke ich einen Wasserkocher?',
    'Was ist ein Vulkan?',
    'Wie lernt ein Kind Fahrradfahren?',
    'Warum gähnen wir?',
    'Wer erfand den Buchdruck?',
  ],
  Chinese: [
    '怎么煮鸡蛋？',
    '法国的首都是哪里？',
    '用简单的话解释相对论',
    '写一首关于春天的诗',
    '太阳系有几颗行星？',
    '病毒和细菌有什么区别？',
    '1998年世界杯冠军是谁？',
    '怎样去除衣服上的油渍？',
    '为什么会打雷？',
    '五英里等于多少公里？',
    '红烧肉怎么做？',
    '光合作用是什么原理？',
    '长城是什么时候修建的？',
    '“画蛇添足”是什么意思？',
    '宇宙有多大年纪？',
    '天空为什么是蓝色的？',
    '《红楼梦》讲了什么故事？',
    '怎么打领带？',
    '144的平方根是多少？',
    '疫苗是怎么起作用的？',
    '怎样在阳台上种番茄？',
    '非洲最高的山是哪座？',
    '如何用Python读取文件？',
    '感冒有哪些症状？',
    '玻璃是怎么制成的？',
    '“早上好”用意大利语怎么说？',
    '什么是通货膨胀？',
    '自行车轮胎破了怎么补？',
    '象棋里的马怎么走？',
    '猫为什么会发出呼噜声？',
    '冰箱是怎么制冷的？',
    '蒙娜丽莎是谁画的？',
    '怎么哄哭闹的婴儿？',
    '什么是黑洞？',
    '怎样更快入睡？',
    '飞机为什么能飞？',
    '活字印刷术是谁发明的？',
    '彩虹是怎么形成的？',
    '怎么清洗水壶里的水垢？',
    '闰年是怎么计算的？',
  ],
};

/**
 * About someone or something known, but the answer was never saved. These are close to real facts,
 * so they are measured without a minimum.
 */
export const NOT_SAVED: string[] = [
  'shoe size of the user',
  'which school did the user go to as a child',
  'does the user have a driving licence for trucks',
  "who is the user's dentist",
  'what did Laura Finch study at university',
  'does Laura Finch have children',
  'how tall is Laura Finch',
  'which law firm works for Project Heron',
  'what colour is the logo of Project Atlas',
  'what time does the user wake up',
  'Welche Schuhgröße hat Stefan Winter?',
  'Hat Stefan Winter Kinder?',
  'Wie heißt der Zahnarzt von Stefan Winter?',
  'Was hat Stefan Winter studiert?',
  'Welche Farbe hat das Logo von Projekt Falke?',
  'Wann steht der Benutzer auf?',
  'Wo hat Stefan Winter seinen letzten Urlaub verbracht?',
  'Welche Haarfarbe hat Stefan Winter?',
  'Welche Anwälte arbeiten für Projekt Falke?',
  'Bei welcher Bank ist der Benutzer?',
  '赵明穿多大的鞋？',
  '赵明有孩子吗？',
  '赵明的牙医是谁？',
  '赵明大学学的是什么专业？',
  '青龙项目的标志是什么颜色？',
  '用户几点起床？',
  '赵明上次去哪里度假？',
  '赵明有多高？',
  '哪家律师事务所为青龙项目工作？',
  '用户在哪家银行开户？',
];

/**
 * Broad questions, as assistants ask at the start of a task. Any fact about one of the entities fits.
 */
export const BROAD: Array<{ question: string; entities: string[] }> = [
  { question: 'user preferences', entities: ['User'] },
  { question: 'what do you know about the user', entities: ['User'] },
  { question: 'user background and interests', entities: ['User'] },
  {
    question: "the user's current projects and work",
    entities: ['User', 'Project', 'Company', 'Team'],
  },
  { question: 'communication style the user likes', entities: ['User'] },
  { question: 'user dietary restrictions, allergies', entities: ['User'] },
  {
    question: 'tools and devices the user works with',
    entities: ['User', 'Team', 'Project', 'Office', 'Printer'],
  },
  { question: 'tell me about Laura Finch', entities: ['Laura Finch'] },
  { question: 'Laura Finch', entities: ['Laura Finch'] },
  { question: 'Project Heron overview, status, people', entities: ['Project Heron'] },
  { question: 'Heron', entities: ['Project Heron'] },
  { question: 'details about client Juniper', entities: ['Client Juniper'] },
  { question: 'Juniper', entities: ['Client Juniper'] },
  { question: 'Project Atlas tech stack', entities: ['Project Atlas'] },
  { question: 'upcoming deadlines', entities: ['Project', 'Projekt', '青龙项目'] },
  { question: 'Was weißt du über Stefan Winter?', entities: ['Stefan Winter'] },
  { question: 'Vorlieben des Benutzers', entities: ['User'] },
  { question: 'Stefan Winter Vorlieben und Hobbys', entities: ['Stefan Winter'] },
  { question: 'Projekt Falke', entities: ['Projekt Falke'] },
  { question: 'Überblick über Projekt Falke', entities: ['Projekt Falke'] },
  { question: 'Informationen zum Kunden Nordlicht', entities: ['Kunde Nordlicht'] },
  { question: 'Woran arbeitet der Benutzer gerade?', entities: ['User'] },
  { question: 'Falke Status', entities: ['Projekt Falke'] },
  { question: '关于赵明你知道什么？', entities: ['赵明'] },
  { question: '用户的偏好', entities: ['User'] },
  { question: '赵明的兴趣爱好', entities: ['赵明'] },
  { question: '青龙项目', entities: ['青龙项目'] },
  { question: '青龙项目的概况', entities: ['青龙项目'] },
  { question: '海星客户的信息', entities: ['海星客户'] },
  { question: '用户目前在做什么工作？', entities: ['User'] },
];
