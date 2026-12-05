const lessons = [
  {
    id: 'focus', tab: '全屏看谱', topic: '浏览谱面', title: '把空间留给乐谱',
    description: '点谱面右上角的全屏按钮，或按 F11。全屏时仍可切换谱式、缩放、练习和编辑。',
    tip: '按 Esc 退出全屏，回到原来的工具面板和钢琴卷帘。',
  },
  {
    id: 'keys', tab: '琴键选音', topic: '右键菜单', title: '弹一下，再选音',
    description: '右键点音符，菜单会出现一组钢琴键。旁边切换八度，点键即可试听，然后选择添加或修改。',
    tip: '「返回上一步」和 Ctrl+Z 都可以撤销最近一次改谱。',
  },
  {
    id: 'drag', tab: '拖动音符', topic: '直接编辑', title: '上下拖到目标音高',
    description: '左键按住音符，往上或往下拖。拖动时会显示目标音高，松开后应用。',
    tip: '拖动保留拍位和时值。还没松开时可按 Esc 取消。',
  },
  {
    id: 'marks', tab: '插入符号', topic: '补充演奏标记', title: '在谱线旁加记号',
    description: '在五线谱的线或空白拍位上点右键，就能添加强弱、延音踏板和速度记号。',
    tip: '右键点音符本身，还可以添加断奏、重音、保持音或延长记号。',
  },
  {
    id: 'music', tab: 'AI 音乐转谱', topic: '导入音乐', title: '一段音乐，两种难度',
    description: '打开「查看 → AI 音乐转谱」并选择音频。歌曲模式会跟随主唱旋律，在谱面上方标出和弦。选好片段后点「生成两种难度」。',
    tip: '每次选 1 至 120 秒，进阶谱可勾选句尾加花。纯钢琴录音可选择「乐器转谱」。',
  },
  {
    id: 'chords', tab: '实时和弦', topic: '查看双手音符', title: '弹下去，看见和弦',
    description: '点左侧工具栏的「实时和弦」。按住琴键时，C4 及以上显示在右手高音谱，低于 C4 的音显示在左手低音谱。松开琴键，音符随即消失。',
    tip: '用电脑键盘同时按住 Z、A、D、G，也可以试出 C 大三和弦。',
  },
  {
    id: 'practice', tab: '选择练习起点', topic: '跟谱练习', title: '点到哪，就从哪练',
    description: '左键点音符选择对应的音组。点五线谱小节里的空白谱线，可以从该小节的第一组音开始。选好后点「开始练习」。',
    tip: '练习中也可以点击跳转。按住音符上下拖动仍可改音高。',
  },
];

export function installTutorial() {
  const $ = (id) => document.getElementById(id);
  const mobile = document.documentElement.dataset.platform === 'mobile';
  const mobileCopy = {
    keys: ['长按音符打开菜单，再点菜单里的钢琴键试听。切换八度后可更改或添加音符。', '触屏设备没有鼠标右键时，长按音符或谱线即可打开编辑菜单。'],
    drag: ['手指按住音符，上下拖动到目标音高。拖动时会显示目标音高，松开后应用。', '拖动保留拍位和时值。还没松开时可抬起手指取消。'],
    marks: ['长按五线谱的线或空白拍位，可以添加强弱、延音踏板和速度记号。', '长按音符本身，还可以添加断奏、重音、保持音或延长记号。'],
    music: ['打开「查看 → AI 音乐转谱」并选择音频。手机会本地估计旋律与和弦，生成两种难度；导出前请对照原曲校对。', '手机每次识别 1 至 60 秒。混合歌曲可能把伴奏识别为旋律，建议先选人声清楚的片段。'],
    chords: ['点左侧工具栏的「实时和弦」。按住底部横向琴键或 USB-MIDI 琴键时，右手与左手的音会分别显示在短谱表上。', '两指同时按住横向琴键可试听简单和弦；USB-MIDI 需要支持 OTG 的手机和 USB 主机模式。'],
    practice: ['点按音符选择对应音组。点小节里的空白谱线，可以从该小节第一组音开始。选好后点「开始练习」。', '练习中点按谱面可以跳转；长按后上下拖动音符可编辑音高。'],
  };
  const dialog = $('tutorial-dialog');
  const settings = $('settings-dialog');
  const stage = $('tutorial-stage');
  const pause = $('tutorial-pause');
  const replay = $('tutorial-replay');
  const prev = $('tutorial-prev');
  const next = $('tutorial-next');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let at = 0;
  let animationRun = 0;

  const steps = lessons.map(({ tab }, index) => {
    const button = document.createElement('button');
    const number = document.createElement('span');
    number.textContent = String(index + 1).padStart(2, '0');
    button.append(number, tab);
    button.onclick = () => show(index);
    return button;
  });
  $('tutorial-steps').replaceChildren(...steps);

  function stopAnimation() {
    animationRun++;
    stage.classList.remove('is-running');
    delete stage.dataset.paused;
    pause.textContent = '暂停';
  }

  function restart() {
    stopAnimation();
    replay.disabled = pause.disabled = reduced.matches;
    if (reduced.matches) return;
    // Flush the previous animation state so replay also works on the same chapter.
    void stage.offsetWidth;
    stage.classList.add('is-running');
    const run = animationRun;
    Promise.allSettled(stage.getAnimations({ subtree: true }).map((animation) => animation.finished)).then(() => {
      if (run === animationRun) pause.disabled = true;
    });
  }

  function show(index) {
    at = index;
    const { id, topic, title } = lessons[index];
    const copy = mobile ? mobileCopy[id] : null;
    const description = copy?.[0] || lessons[index].description;
    const tip = copy?.[1] || lessons[index].tip;
    stage.dataset.scene = id;
    $('tutorial-count').textContent = String(index + 1).padStart(2, '0') + ' / ' + String(lessons.length).padStart(2, '0');
    $('tutorial-topic').textContent = topic;
    $('tutorial-lesson-title').textContent = title;
    $('tutorial-description').textContent = description;
    $('tutorial-tip').textContent = tip;
    steps.forEach((button, i) => {
      if (i === at) button.setAttribute('aria-current', 'step');
      else button.removeAttribute('aria-current');
    });
    prev.disabled = !at;
    next.textContent = at === lessons.length - 1 ? '完成教程' : '下一步';
    restart();
  }

  $('open-tutorial').onclick = () => {
    settings.close();
    dialog.showModal();
    show(0);
    steps[0].focus();
  };
  dialog.addEventListener('close', () => {
    stopAnimation();
    settings.showModal();
    $('open-tutorial').focus();
  });
  replay.onclick = restart;
  pause.onclick = () => {
    const paused = stage.dataset.paused !== 'true';
    stage.dataset.paused = paused;
    pause.textContent = paused ? '继续播放' : '暂停';
  };
  prev.onclick = () => show(at - 1);
  next.onclick = () => {
    if (at === lessons.length - 1) dialog.close();
    else show(at + 1);
  };
  reduced.addEventListener('change', () => { if (dialog.open) restart(); });
}
