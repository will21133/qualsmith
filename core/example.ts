// An example project: three short (invented) interviews with students about online learning,
// a small codebook, cases with attributes and some coding, so a new user can try everything at once.
import { emptyProject, applyChange, type Project } from './model.ts';
import * as ops from './ops.ts';

const EN = {
  name: 'Example: students on online learning',
  description: 'Three invented interviews with university students about studying online. Made for trying Qualsmith.',
  coder: 'Me',
  docs: [
    {
      name: 'Interview Mia.txt',
      text: `I: Thank you for taking part. Could you start by telling me how your courses ran this year?
Mia: Most of them were online, with one lab session on campus every second week. The lectures were recorded, so I could watch them whenever I wanted.
I: How did that work for you?
Mia: At first I loved it. I could do the lectures in the evening and work during the day. But after a few weeks I started falling behind, because nothing forced me to keep up.
I: What helped when you fell behind?
Mia: My statistics tutor noticed that I had not handed in two exercises. She sent me an email and offered a short call. That call honestly saved the course for me. She explained the parts I was stuck on and told me which exercises mattered most.
I: Did you have contact with other students?
Mia: Not really. We had a group chat, but people only used it before deadlines. I miss just sitting next to someone and asking a quick question. Sometimes I went a whole week without talking to anyone from my course.
I: Were there any technical problems?
Mia: The video platform crashed during one exam and I lost twenty minutes. The university gave us extra time afterwards, but I was so stressed that I could not think clearly.
I: If you could change one thing, what would it be?
Mia: More small-group sessions, even online. When there are only six of us, people actually talk.`,
    },
    {
      name: 'Interview Daniel.txt',
      text: `I: Could you describe a normal study week for you this year?
Daniel: I have a part-time job and two younger brothers at home, so for me online teaching was the only way I could study at all. I watch lectures on the bus and do the reading at night.
I: What has been difficult?
Daniel: The amount of work. Every course added weekly quizzes on top of the essays, so there was always something due. Some weeks I had six deadlines and I just did the minimum to pass.
I: How did your teachers respond to that?
Daniel: It depended a lot on the teacher. One lecturer answered questions on the forum within an hour, even late in the evening. Another never replied, so we stopped asking. Feedback on essays often came after the next essay was already due, which made it useless.
I: How did you feel about studying alone?
Daniel: Honestly, it suited me. I do not need people around me to work. But I know my friends found it very lonely.
I: Did technology get in the way?
Daniel: Our internet at home is slow when everyone is online. I often had to turn my camera off in seminars, and then I felt like I was not really part of the discussion.
I: What would make online study better for you?
Daniel: Fewer small assessments and faster feedback. And I would keep the recorded lectures; without them I could not have done this year.`,
    },
    {
      name: 'Interview Sara.txt',
      text: `I: What was your experience of online learning this year?
Sara: Mixed. The flexibility was great, because I could repeat the parts of a lecture I did not understand. But I felt very isolated, especially in the winter.
I: Can you say more about feeling isolated?
Sara: I moved to the city for university and I did not know anyone. With everything online I never met my classmates properly. I would sit in my room for days, and it started to affect my mood.
I: Did anyone at the university notice?
Sara: My personal tutor did. In one of our check-ins I said I was struggling, and she pointed me to the student support service and checked on me again two weeks later. That meant a lot.
I: How was the workload?
Sara: Heavy, but manageable once I made a timetable. The problem was that deadlines were spread across different websites, so it was easy to miss one.
I: Anything else you want to add?
Sara: Teachers who used the chat and asked us questions during live sessions made a huge difference. In those classes I felt like a student again, not just someone watching videos.`,
    },
  ],
  codes: [
    { name: 'Teacher support', description: 'Any help, attention or contact from teaching staff, including tutors.', sub: [
      { name: 'Availability', description: 'Teachers being reachable or responding quickly (or not).' },
      { name: 'Proactive contact', description: 'Teachers reaching out first, e.g. after noticing a problem.' },
      { name: 'Feedback', description: 'Comments on work and its timing.' },
    ] },
    { name: 'Flexibility', description: 'Being able to choose when and where to study; recorded lectures.' },
    { name: 'Workload', description: 'Amount and spread of assessments and tasks.' },
    { name: 'Isolation', description: 'Lack of contact with other students; loneliness.' },
    { name: 'Technology problems', description: 'Platforms, internet or devices getting in the way of learning.' },
  ],
  coding: [
    ['Interview Mia.txt', 'The lectures were recorded, so I could watch them whenever I wanted.', 'Flexibility'],
    ['Interview Mia.txt', 'My statistics tutor noticed that I had not handed in two exercises. She sent me an email and offered a short call.', 'Teacher support › Proactive contact'],
    ['Interview Mia.txt', 'I miss just sitting next to someone and asking a quick question. Sometimes I went a whole week without talking to anyone from my course.', 'Isolation'],
    ['Interview Mia.txt', 'The video platform crashed during one exam and I lost twenty minutes.', 'Technology problems'],
    ['Interview Daniel.txt', 'Every course added weekly quizzes on top of the essays, so there was always something due.', 'Workload'],
    ['Interview Daniel.txt', 'One lecturer answered questions on the forum within an hour, even late in the evening. Another never replied, so we stopped asking.', 'Teacher support › Availability'],
    ['Interview Daniel.txt', 'Feedback on essays often came after the next essay was already due, which made it useless.', 'Teacher support › Feedback'],
    ['Interview Sara.txt', 'I felt very isolated, especially in the winter.', 'Isolation'],
  ],
  attributes: ['Participant', 'Gender', 'Year of study', 'Works part-time'],
  cases: [
    ['Mia', 'Female', '2', 'Yes'],
    ['Daniel', 'Male', '1', 'Yes'],
    ['Sara', 'Female', '1', 'No'],
  ],
};

const ZH: typeof EN = {
  name: '示例：大学生谈线上学习',
  description: '三段虚构的大学生访谈，主题是线上学习。用来试用 Qualsmith。',
  coder: '我',
  docs: [
    {
      name: '访谈 小林.txt',
      text: `访谈者：谢谢你参加。先说说这学期你的课程是怎么上的？
小林：大部分课都在线上，每两周去学校上一次实验课。讲课都有录像，我想什么时候看都可以。
访谈者：这种方式对你来说怎么样？
小林：一开始我很喜欢。白天打工，晚上看课。可是过了几周我就开始落下了，因为没有什么逼着我跟上进度。
访谈者：落下的时候，什么帮到了你？
小林：统计课的助教发现我有两次作业没交，就给我发邮件，约我简单通个话。说实话，那次通话救了我这门课。她讲清楚了我卡住的地方，还告诉我哪些练习最重要。
访谈者：你和其他同学有联系吗？
小林：不太有。我们有个群，但大家只在截止日期前才说话。我很怀念坐在别人旁边、随口问个问题的感觉。有时候一整个星期都没和同专业的人说过话。
访谈者：遇到过技术问题吗？
小林：有一次考试时视频平台崩了，我损失了二十分钟。学校后来给我们补了时间，但我当时太紧张，脑子都转不动了。
访谈者：如果能改变一件事，你会改什么？
小林：多一些小组讨论，哪怕是线上的。只有六个人的时候，大家才真的会开口。`,
    },
    {
      name: '访谈 大伟.txt',
      text: `访谈者：能描述一下你这学期普通的一周吗？
大伟：我在做兼职，家里还有两个弟弟，所以对我来说，线上上课是我能读书的唯一办法。我在公交车上听课，晚上看文献。
访谈者：有什么困难？
大伟：作业量。每门课在论文之外又加了每周小测，所以总有东西要交。有几周我有六个截止日期，只能做到及格为止。
访谈者：老师们是怎么回应的？
大伟：很看老师。有一位老师在论坛上一小时内就回答问题，晚上也是。另一位从来不回，我们就不问了。论文反馈经常在下一篇论文都要交了才来，这样就没什么用了。
访谈者：一个人学习感觉怎么样？
大伟：说实话挺适合我。我不需要身边有人才能学习。但我知道我的朋友们觉得很孤单。
访谈者：技术方面有影响吗？
大伟：家里网速在大家都上网的时候很慢。研讨课上我经常只能关掉摄像头，这样我就觉得自己没真正参与讨论。
访谈者：怎样才能让线上学习对你更好？
大伟：少一些小作业，反馈快一点。录播课我会保留，没有录播我这一年根本读不下来。`,
    },
    {
      name: '访谈 小雅.txt',
      text: `访谈者：这学期你的线上学习体验怎么样？
小雅：好坏参半。很灵活，听不懂的地方可以反复看。但我觉得非常孤独，尤其是冬天。
访谈者：能多说说孤独的感觉吗？
小雅：我是为了上大学才搬到这个城市的，一个人都不认识。什么都在线上，我从没好好见过同学。我会在房间里一待好几天，情绪也开始受影响。
访谈者：学校里有人注意到吗？
小雅：我的导师注意到了。有一次面谈我说自己状态不好，她把我介绍给学生支持中心，两周后又来问我怎么样。这对我意义很大。
访谈者：作业量怎么样？
小雅：很重，但我做了时间表以后就能应付。问题是截止日期分散在不同的网站上，很容易漏掉一个。
访谈者：还有什么想补充的吗？
小雅：会在直播课上用聊天框、向我们提问的老师，差别非常大。在那样的课上，我觉得自己又像个学生了，而不只是在看视频。`,
    },
  ],
  codes: [
    { name: '教师支持', description: '来自教师（包括助教、导师）的任何帮助、关注或联系。', sub: [
      { name: '可及性', description: '教师是否联系得上、回复是否及时。' },
      { name: '主动联系', description: '教师主动联系学生，例如发现问题之后。' },
      { name: '反馈', description: '对作业的评语及其时机。' },
    ] },
    { name: '灵活性', description: '可以自己选择学习的时间和地点；录播课。' },
    { name: '作业量', description: '作业、测验的数量和分布。' },
    { name: '孤独感', description: '缺少与同学的接触；孤单。' },
    { name: '技术问题', description: '平台、网络或设备妨碍学习。' },
  ],
  coding: [
    ['访谈 小林.txt', '讲课都有录像，我想什么时候看都可以。', '灵活性'],
    ['访谈 小林.txt', '统计课的助教发现我有两次作业没交，就给我发邮件，约我简单通个话。', '教师支持 › 主动联系'],
    ['访谈 小林.txt', '我很怀念坐在别人旁边、随口问个问题的感觉。有时候一整个星期都没和同专业的人说过话。', '孤独感'],
    ['访谈 小林.txt', '有一次考试时视频平台崩了，我损失了二十分钟。', '技术问题'],
    ['访谈 大伟.txt', '每门课在论文之外又加了每周小测，所以总有东西要交。', '作业量'],
    ['访谈 大伟.txt', '有一位老师在论坛上一小时内就回答问题，晚上也是。另一位从来不回，我们就不问了。', '教师支持 › 可及性'],
    ['访谈 大伟.txt', '论文反馈经常在下一篇论文都要交了才来，这样就没什么用了。', '教师支持 › 反馈'],
    ['访谈 小雅.txt', '但我觉得非常孤独，尤其是冬天。', '孤独感'],
  ],
  attributes: ['受访者', '性别', '年级', '是否兼职'],
  cases: [
    ['小林', '女', '2', '是'],
    ['大伟', '男', '1', '是'],
    ['小雅', '女', '1', '否'],
  ],
};

export function exampleProject(lang: 'en' | 'zh'): Project {
  const X = lang === 'zh' ? ZH : EN;
  let p = emptyProject(X.name, X.coder);
  p = { ...p, description: X.description };
  const me = p.users[0].id;
  const step = (ch: Parameters<typeof applyChange>[1]) => (p = applyChange(p, ch).project);
  const docIds: string[] = [];
  for (const d of X.docs) {
    const r = ops.addDocument(p, d.name, d.text);
    step(r.change);
    docIds.push(r.doc.id);
  }
  for (const c of X.codes) {
    const r = ops.addCode(p, { name: c.name, description: c.description, user: me });
    step(r.change);
    for (const s of c.sub ?? []) step(ops.addCode(p, { name: s.name, description: s.description, parent: r.code.id, user: me }).change);
  }
  for (const [doc, quote, code] of X.coding) {
    const d = p.documents.find((x) => x.name === doc)!;
    const [s, e] = ops.findQuote(d.text, quote)[0];
    const c = p.codes.find((x) => (code.includes('›') ? x.name === code.split('›')[1].trim() : x.name === code))!;
    step(ops.codeSpan(p, { doc: d.id, start: s, end: e, code: c.id, user: me }).change);
  }
  step(ops.casesFromTable(p, X.attributes, X.cases).change);
  // Cases hold the documents with their name
  for (const c of p.cases) {
    const d = p.documents.find((x) => x.name.includes(c.name));
    if (d && !c.docs.length) step(ops.upsertCase(p, { id: c.id, name: c.name, docs: [d.id] }).change);
  }
  step(ops.writeMemo(p, { target: { kind: 'project' }, title: lang === 'zh' ? '研究问题' : 'Research question', text: lang === 'zh' ? '大学生如何描述线上学习中的支持与困难？' : 'How do university students describe support and difficulties in online learning?', user: me }).change);
  void docIds;
  return p;
}
