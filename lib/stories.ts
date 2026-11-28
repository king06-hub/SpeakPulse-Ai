export type StoryHint = { phrase: string; meaning_th: string };

export type Story = {
  id: number;
  title: string;
  /** Short uppercase genre tag shown on the card, e.g. "FUNNY HOAX". */
  category: string;
  coverImage: string;
  /** The story, told aloud in a casual, friend-like voice (4-6 sentences). */
  storyText: string;
  /** A casual friend-to-friend question that invites the learner's honest reaction. */
  openingQuestion: string;
  storySummaryTh: string;
  /** 3-4 casual English reaction phrases so learners have inspiration for expressing feelings. */
  reactionHints: StoryHint[];
};

const img = (id: string) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=1200&q=70`;

export const STORIES: Story[] = [
  {
    id: 1,
    title: "The Spaghetti-Harvest Tree",
    category: "FUNNY HOAX",
    coverImage: img("1621996346565-e3dbc646d9a9"),
    storyText:
      "Okay, you have to hear this one. On April Fools' Day in 1957, a serious BBC news show aired a report about a family in Switzerland happily harvesting spaghetti from trees. You could see women pulling long, perfect noodles off branches and laying them out in the sun to dry. The calm, official voice of the narrator made it sound totally real, and millions of people were watching. The best part is that loads of viewers phoned the BBC asking how they could grow their own spaghetti tree. And the BBC's answer was basically, put a piece of spaghetti in a tin of tomato sauce and hope for the best.",
    openingQuestion: "Haha, honestly, do you think you would have fallen for it too? Be honest!",
    storySummaryTh:
      "ในวันเอพริลฟูลปี 1957 รายการข่าวของ BBC ออกอากาศรายงานเรื่องครอบครัวชาวสวิสเก็บเส้นสปาเกตตีจากต้นไม้ ผู้ชมหลายล้านคนดูอยู่ และหลายคนโทรไปถามว่าจะปลูกต้นสปาเกตตีเองได้อย่างไร",
    reactionHints: [
      { phrase: "No way, that's hilarious!", meaning_th: "ไม่จริงน่า ตลกมาก!" },
      { phrase: "I totally would have fallen for it.", meaning_th: "ฉันหลงเชื่อแน่ๆ" },
      { phrase: "People were so gullible back then.", meaning_th: "สมัยก่อนคนเชื่อง่ายจังเลย" },
      { phrase: "Honestly, I'd just want the pasta.", meaning_th: "จริงๆ ฉันแค่อยากได้พาสต้า" },
    ],
  },
  {
    id: 2,
    title: "The Truman Show Dilemma",
    category: "MOVIE TWIST",
    coverImage: img("1485846234645-a62644f84728"),
    storyText:
      "Picture this. You've lived in the same cozy little town your whole life, and everyone is super friendly. Then one morning a studio light falls out of the sky, and you slowly realize your whole hometown is one giant TV set. Your neighbors, your boss, even your best friend are all actors, and millions of strangers have been watching your life like a reality show. That's the idea behind the movie The Truman Show, and it still gives me chills.",
    openingQuestion: "So, be honest, what would you do if you found out your whole life was a show?",
    storySummaryTh:
      "ลองจินตนาการว่าคุณอาศัยอยู่ในเมืองเล็กๆ มาตลอดชีวิต แล้ววันหนึ่งพบว่าทั้งเมืองคือกองถ่ายขนาดยักษ์ เพื่อนบ้านและเพื่อนสนิทเป็นนักแสดง และมีคนนับล้านดูชีวิตคุณอยู่ เหมือนในหนังเรื่อง The Truman Show",
    reactionHints: [
      { phrase: "That would freak me out.", meaning_th: "ฉันคงตกใจมาก" },
      { phrase: "I'd want to escape right away.", meaning_th: "ฉันอยากหนีออกไปทันที" },
      { phrase: "Honestly, I'd confront everyone.", meaning_th: "จริงๆ ฉันคงไปเผชิญหน้ากับทุกคน" },
      { phrase: "I'd wave at the cameras, haha.", meaning_th: "ฉันคงโบกมือให้กล้อง ฮ่าๆ" },
    ],
  },
  {
    id: 3,
    title: "The Great Emu War of Australia",
    category: "WEIRD TRUE STORY",
    coverImage: img("1452570053594-1b985d6ea890"),
    storyText:
      "This is a real thing that actually happened. In 1932, about twenty thousand emus were trampling the wheat farms in Western Australia. So the government sent in soldiers with machine guns to deal with them. But the emus kept splitting into tiny groups and running around so fast that the soldiers could barely hit them. After a few weeks and thousands of bullets, the army gave up and went home. Everyone jokes that the emus won the war.",
    openingQuestion: "Right?! What do you think, how do you lose a war to a bunch of birds?",
    storySummaryTh:
      "ปี 1932 นกอีมูราว 20,000 ตัวบุกทำลายไร่ข้าวสาลีในออสเตรเลียตะวันตก รัฐบาลส่งทหารพร้อมปืนกลไปจัดการ แต่นกแตกฝูงวิ่งเร็วจนยิงแทบไม่โดน สุดท้ายทหารถอนกำลัง คนจึงล้อกันว่านกอีมูชนะสงคราม",
    reactionHints: [
      { phrase: "Wait, seriously? That's insane!", meaning_th: "เดี๋ยวนะ จริงเหรอ บ้ามาก!" },
      { phrase: "I can't believe the army lost.", meaning_th: "ไม่อยากเชื่อเลยว่ากองทัพแพ้" },
      { phrase: "Those emus were legends.", meaning_th: "นกอีมูพวกนั้นตำนานจริง" },
      { phrase: "That's so embarrassing, haha.", meaning_th: "น่าอายมาก ฮ่าๆ" },
    ],
  },
  {
    id: 4,
    title: "Inception Dream Heist",
    category: "SCI-FI VIBE",
    coverImage: img("1419242902214-272b3f66ee7a"),
    storyText:
      "Okay, imagine a world where you can walk right into someone else's dream. That's the idea in the movie Inception, where a team sneaks into people's minds to plant a single idea. And the wild part is, you'd never know the idea wasn't yours. Now imagine you also have a choice. You could use this power for one big secret mission, or you could stay inside a perfect dream world forever, where nothing ever goes wrong.",
    openingQuestion: "Soooo, which one would you pick, and why? Plant one idea or live in the dream?",
    storySummaryTh:
      "ลองจินตนาการถึงโลกที่คุณเดินเข้าไปในความฝันของคนอื่นได้ เหมือนในหนังเรื่อง Inception ที่ทีมลับแอบปลูกความคิดเดียวลงในจิตใจคน แล้วคุณเลือกได้ว่าจะใช้พลังนี้ทำภารกิจ หรืออยู่ในโลกความฝันที่สมบูรณ์แบบไปตลอด",
    reactionHints: [
      { phrase: "Ooh, tough choice.", meaning_th: "โอ้ เลือกยากจัง" },
      { phrase: "I'd stay in the dream, no question.", meaning_th: "ฉันอยู่ในฝันแน่นอน" },
      { phrase: "I'd plant an idea for my boss, haha.", meaning_th: "ฉันจะฝังความคิดให้เจ้านาย ฮ่าๆ" },
      { phrase: "That sounds kind of scary, though.", meaning_th: "แต่ก็ฟังดูน่ากลัวเหมือนกัน" },
    ],
  },
  {
    id: 5,
    title: "The Fiji Mermaid & Victorian Pranks",
    category: "FUNNY HOAX",
    coverImage: img("1505142468610-359e7d316be0"),
    storyText:
      "So back in 1842, the famous showman P.T. Barnum put a real, actual mermaid on display in New York. Well, that's what the posters said. In reality, it was the top half of a monkey stitched onto the tail of a fish, all dried up and kind of creepy looking. But people lined up to see it, paid for tickets, and many of them seriously wondered if mermaids were real. Barnum knew exactly what he was doing, and honestly, it worked like magic.",
    openingQuestion: "Be honest, would you have paid to see it? What would you have thought?",
    storySummaryTh:
      "ในปี 1842 นักแสดงชื่อดัง พี.ที. บาร์นัม จัดแสดง \"นางเงือก\" ที่นิวยอร์ก ซึ่งจริงๆ คือครึ่งตัวบนของลิงเย็บติดกับหางปลาที่ตากแห้ง แต่คนก็ต่อคิวซื้อตั๋วเข้าไปดู และหลายคนสงสัยจริงๆ ว่านางเงือกมีอยู่จริงหรือเปล่า",
    reactionHints: [
      { phrase: "I'd totally pay to see that.", meaning_th: "ฉันยอมจ่ายไปดูแน่ๆ" },
      { phrase: "That's actually kind of genius.", meaning_th: "จริงๆ มันฉลาดมากนะ" },
      { phrase: "Come on, that looks so fake!", meaning_th: "ไม่เอาน่า มันดูปลอมมาก!" },
      { phrase: "People were so easy to fool.", meaning_th: "คนสมัยนั้นถูกหลอกง่ายจัง" },
    ],
  },
  {
    id: 6,
    title: "Groundhog Day Time Loop",
    category: "MOVIE PLOT",
    coverImage: img("1501139083538-0139583c060f"),
    storyText:
      "Let's say you wake up one Tuesday morning, and nothing seems unusual. You go to work, have a normal day, and go to bed. Then you wake up, and it's the same Tuesday again, with the same alarm, the same conversations, everything. It keeps happening, over and over, and nobody else remembers a thing. That's the idea of the movie Groundhog Day, where one grumpy guy is stuck in the same day for what feels like forever.",
    openingQuestion: "So what would you do? Would you go a little crazy, or learn every skill on Earth?",
    storySummaryTh:
      "สมมติคุณตื่นขึ้นมาในวันอังคารธรรมดาๆ แล้วพบว่าต้องใช้ชีวิตวันเดิมซ้ำแล้วซ้ำอีก มีแต่คุณที่จำได้ เหมือนในหนังเรื่อง Groundhog Day คุณจะเสียสติ หรือจะใช้เวลานั้นเรียนรู้ทักษะทุกอย่างบนโลก",
    reactionHints: [
      { phrase: "I'd learn the piano and cooking.", meaning_th: "ฉันจะเรียนเปียโนกับทำอาหาร" },
      { phrase: "I'd go nuts after a week.", meaning_th: "ฉันคงบ้าภายในหนึ่งสัปดาห์" },
      { phrase: "Honestly, I'd just eat whatever I want.", meaning_th: "จริงๆ ฉันคงกินอะไรก็ได้ที่อยากกิน" },
      { phrase: "That sounds kind of awesome.", meaning_th: "ฟังดูสุดยอดไปเลย" },
    ],
  },
  {
    id: 7,
    title: "The \"Dihydrogen Monoxide\" Ban Petition",
    category: "FUNNY HOAX",
    coverImage: img("1548839140-29a749e1cf4d"),
    storyText:
      "Here's a funny one. In 1997, a fourteen-year-old kid named Nathan Zohner did a science fair project to see how gullible people are. He told his classmates about a scary chemical called dihydrogen monoxide. He said it causes sweating, it's found in tumors, and it can kill you if you breathe it in. Out of fifty students, forty-three voted to ban it. Of course, dihydrogen monoxide is just plain water, so they basically voted to ban water!",
    openingQuestion: "Haha, so, be honest, do you think you would have signed that petition?",
    storySummaryTh:
      "ในปี 1997 เด็กอายุ 14 ปีชื่อ นาธาน โซเนอร์ ทำโปรเจกต์วิทยาศาสตร์ทดสอบว่าคนเชื่อง่ายแค่ไหน เขาบอกเพื่อนว่า \"ไดไฮโดรเจนมอนอกไซด์\" เป็นสารเคมีอันตราย นักเรียน 43 จาก 50 คนโหวตให้แบน ทั้งที่มันคือน้ำธรรมดา",
    reactionHints: [
      { phrase: "Oh no, that's so funny!", meaning_th: "โอ๊ย ตลกมาก!" },
      { phrase: "It sounds scary, I'd have signed it.", meaning_th: "ฟังดูน่ากลัว ฉันคงเซ็นไปแล้ว" },
      { phrase: "Smart kid, honestly.", meaning_th: "เด็กฉลาดจริงๆ" },
      { phrase: "Science words can fool anyone.", meaning_th: "ศัพท์วิทยาศาสตร์หลอกได้ทุกคน" },
    ],
  },
  {
    id: 8,
    title: "Toy Story After Midnight",
    category: "POP CULTURE",
    coverImage: img("1558060370-d644479cb6f7"),
    storyText:
      "Okay, think about this for a second. Remember your favorite toy from when you were little? Now imagine that every time you leave your bedroom, your toys and gadgets wake up and start living their own lives. Your robot is planning a party, your old teddy bear is gossiping, and your phone charger is just trying to survive. That's basically the world of Toy Story, and it makes me look at my room differently.",
    openingQuestion: "If your toys came alive, which one would be your best friend, and which one would cause trouble?",
    storySummaryTh:
      "ลองนึกถึงของเล่นชิ้นโปรดสมัยเด็ก แล้วจินตนาการว่าทุกครั้งที่คุณออกจากห้อง ของเล่นและข้าวของจะตื่นขึ้นมาใช้ชีวิตของตัวเอง เหมือนโลกใน Toy Story คุณจะมองห้องนอนต่างไปจากเดิม",
    reactionHints: [
      { phrase: "My teddy bear would be my best friend.", meaning_th: "หมีของฉันคงเป็นเพื่อนสนิท" },
      { phrase: "The robot would definitely cause trouble.", meaning_th: "หุ่นยนต์ต้องก่อเรื่องแน่" },
      { phrase: "That's both cute and creepy.", meaning_th: "ทั้งน่ารักและน่าขนลุก" },
      { phrase: "I'd never sleep again, haha.", meaning_th: "ฉันคงไม่ได้นอนอีกเลย ฮ่าๆ" },
    ],
  },
  {
    id: 9,
    title: "The Emperor Who Declared War on the Ocean",
    category: "WEIRD HISTORY",
    coverImage: img("1552832230-c0197dd311b5"),
    storyText:
      "This one comes from ancient Rome, and it sounds like a joke. The emperor Caligula marched his army all the way to the coast, lined them up on the beach, and told them to attack the sea. Then, after the soldiers charged at the waves, he ordered them to collect seashells as war trophies. He called them the spoils of the ocean. Historians still argue about whether it really happened exactly like that, but it's way too funny to forget.",
    openingQuestion: "What do you think was going on in his head? Was he a genius or just totally crazy?",
    storySummaryTh:
      "จักรพรรดิคาลิกูลาแห่งโรมันเดินทัพไปถึงชายฝั่ง สั่งทหารเข้าแถวบนหาดและให้โจมตีทะเล จากนั้นสั่งให้เก็บเปลือกหอยเป็นของที่ยึดได้จากสงครามกับมหาสมุทร นักประวัติศาสตร์ยังเถียงกันว่าเรื่องนี้เกิดขึ้นจริงเป๊ะๆ หรือเปล่า",
    reactionHints: [
      { phrase: "He was totally out of his mind.", meaning_th: "เขาเสียสติไปแล้วจริงๆ" },
      { phrase: "Maybe it was a power move.", meaning_th: "บางทีมันอาจเป็นการแสดงอำนาจ" },
      { phrase: "Imagine being one of those soldiers.", meaning_th: "ลองนึกว่าเป็นหนึ่งในทหารพวกนั้นสิ" },
      { phrase: "I can't tell if that's true or not.", meaning_th: "ฉันบอกไม่ได้ว่าจริงหรือเปล่า" },
    ],
  },
  {
    id: 10,
    title: "The Box Button Dilemma",
    category: "MORAL TWIST",
    coverImage: img("1513885535751-8b9238bd345a"),
    storyText:
      "Alright, this one is a real brain teaser. Imagine someone knocks on your door and hands you a small box with a big red button on top. They say, if you press the button, you instantly get one million dollars. But somewhere in the world, a stranger you will never meet will lose the memory of their favorite day. You don't know who they are, and nobody will ever find out it was you. It's a famous moral puzzle, and people argue about it for hours.",
    openingQuestion: "So, would you press it? Tell me honestly, how are you feeling about this one?",
    storySummaryTh:
      "ลองจินตนาการว่ามีคนยื่นกล่องใบเล็กที่มีปุ่มสีแดงให้คุณ ถ้ากดปุ่มจะได้เงินหนึ่งล้านดอลลาร์ทันที แต่คนแปลกหน้าที่ไหนสักแห่งจะลืมความทรงจำเกี่ยวกับวันที่เขารักที่สุด และไม่มีใครรู้ว่าเป็นฝีมือคุณ คุณจะกดไหม",
    reactionHints: [
      { phrase: "Ooh, that's a tough one.", meaning_th: "โอ้ ข้อนี้ยากมาก" },
      { phrase: "I don't think I could press it.", meaning_th: "ฉันคงกดไม่ลง" },
      { phrase: "A million dollars is a lot, though.", meaning_th: "แต่หนึ่งล้านดอลลาร์ก็เยอะนะ" },
      { phrase: "It would haunt me forever.", meaning_th: "มันคงหลอกหลอนฉันตลอดไป" },
    ],
  },
];