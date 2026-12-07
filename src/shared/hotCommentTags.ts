import {
  ROOM_MODE_CONFIGS,
  formatRoomScheduleLabel,
  formatUpcomingCountdown,
  getRoomAllStarterMembers,
  getRoomDisplayState,
  getRoomStartTimestampMs,
  getRoomTotalStarterSlots,
  getShanghaiDateKey,
  getShanghaiWeekKeyFromDateKey,
  isDiningRoom,
} from './scoring';
import type {
  CommentRecord,
  DailyStyleTitleBuckets,
  MatchRoom,
  PlayerSummary,
} from './types';
import {
  applyQuickCommentSentence,
  expandHotCommentTagToSentence as expandHupuSentenceCore,
  type ExpandTagSentenceOptions,
} from './hupuQuickSentences';

export { applyQuickCommentSentence };
export type TagMood = 'praise' | 'roast' | 'neutral';

export interface PlayerStyleTitle {
  label: string;
  tone: 'elite' | 'roast' | 'hype';
}

export type PlayerCardMetaTone = 'live' | 'upcoming' | 'recent' | 'default';

export interface PlayerCardMetaItem {
  text: string;
  tone?: PlayerCardMetaTone;
}

// ============================================================================
// 1. 1,000+ 去重篮球 / NBA / CBA / 虎扑 / 园区熟人局热词库
//    采用紧凑词典 + 按需缓存解析，零网络请求、gzip 体积极小
// ============================================================================

const RAW_PRAISE_CORE =
  '神准|三分雨|百步穿杨|无解干拔|后仰美如画|降维打击|园区MVP|关键先生|大心脏|末节之王|' +
  '攻防一体|防守大闸|铁血防守|遮天蔽日|死亡缠绕|一防级别|护框神兽|篮板怪兽|二次进攻无敌|' +
  '好传|上帝视角|手术刀传球|球场指挥官|控场大师|不看人传球|穿针引线|喂饼大师|团队大脑|' +
  '体力怪|跑不死|永动机|拼命三郎|满场飞奔|不知疲倦|每球必争|球场铁人|全场领防|' +
  '一步过人|脚踝终结者|欧洲步丝滑|变向如风|人球合一|节奏大师|突破犀利|拉杆帅呆|滞空拉满|' +
  '中投靓仔|翻身跳投|勾手老大爷|梦幻脚步|背打无解|篮下终结稳|造犯规大师|罚球稳如狗|' +
  '人类精华|超巨表现|统治级发挥|carry全场|一己之力|单核带队|救世主|绝杀之王|冷血杀手|' +
  '手感发烫|投篮包极品|手起刀落|抬手就有|接球就投|底角狙击手|logo三分|迎射干拔|丝滑如德芙|' +
  '外线炮台|高炮台|空间型内线|3D极品|冠军拼图|最佳第六人|板凳匪徒|微波炉射手|即插即用|' +
  '球商拉满|大局观顶级|无私分享球|挡拆顺下稳|空切鬼魅|无球跑动教科书|战术核心|定海神针|' +
  '今天太硬了|真男人|打服对手|尊重拉满|满级号炸鱼|园区天花板|今日最强|实至名归|毫无争议|' +
  '球场大腿级|老将风范拉满|首发核心水准|野球场统治者|公园大爷克星|全明星表现|FMVP水准|' +
  '抢断机器|鹰眼预判|切球干净|协防教科书|补防及时|单防锁死|禁飞区|火锅盛宴|排球大帽|' +
  '卡位教科书|前场板收割机|摘板如探囊取物|篮板痴汉|内线支柱|一柱擎天|强硬2+1|对抗拉满|' +
  '节奏感无敌|假动作逼真|晃飞防守人|急停稳准狠|抛投丝滑|小抛投无解|左手同样犀利|左右开弓|' +
  '越到关键越稳|逆风翻盘功臣|连得8分带走|一波流发动机|快攻箭头|反击一条龙|追身大帽|' +
  '情绪价值拉满|队友最爱|自带体系|球场润滑剂|老将风范|越老越妖|经验老道|稳如老狗|' +
  '今天这状态没谁了|打球真好看|观赏性拉满|集锦制造机|十佳球预定|今日之星|妥妥满分|' +
  '三分线外一步就能投|出手就是空心|篮筐今天像大海|防不住根本防不住|对面教练要叫暂停了|' +
  '谁防谁头疼|包夹都没用|单防等于送分|这球商不去打职业可惜了|园区第一得分手|园区第一控卫|' +
  '园区第一中锋|园区第一3D|园区最佳防守|园区最佳新秀|园区常青树|今日劳模|满分答卷|' +
  '基本功扎实|三威胁教科书|试探步大师|拜佛晃飞|转身抹过|垫步强起|空中换手上篮|打板稳准|' +
  '接锅侠|拆炸弹专家|压哨神仙球|高难度命中|顶人强投还进|丝毫不讲理|这就是巨星哨|硬解能力强|' +
  '默默干脏活累活|掩护质量极高|扎实卡位|积极回防|不粘球不乱投|效率之王|命中率爆炸|正负值拉满';

const RAW_ROAST_CORE =
  '铁匠|打铁声响彻园区|寒冰射手|呼吸权警告|建议没收呼吸权|卧底实锤|对面第六人|最佳对手|' +
  '手感冻成冰棍|今天没带瞄准镜|篮筐都要砸歪了|三不沾预警|空气球大师|打铁匠首席|钢铁厂厂长|' +
  '粘球|球到手里就不见了|眼里只有篮筐|独狼本色|传球键抠掉了|拒绝分享球|单打一万年|低头闷冲|' +
  '早退买水|下次带水|水费记账上|场边气氛组|折返跑专家|全场散步|眼神防守|步步目送|空气防守|' +
  '失误大王|黄油手|传球给观众|给对面发快攻|运球砸脚|走步违例常客|进攻犯规专业户|犯规麻烦|' +
  '体力条见底|打五分钟喘十分钟|双手叉腰|请求场边吸氧|心肺功能告急|下半场隐身|第四节消失|' +
  '上篮过桥|空篮不进|五大囧预定|奥尼尔看了都摇头|今日冥场面|建议回炉重造|状态稀碎|手感冰凉|' +
  '一顿操作猛如虎|运球十秒原地不动|假动作把自己晃晕|干拔打侧沿|后仰变后倒|拉杆变拉胯|' +
  '篮板全靠目送|卡位全靠意念|防守全靠喊|进攻全靠蒙|蒙进一个吹一年|运气球之王|玻璃心预警|' +
  '今天属于反向carry|对面MVP|给对面送温暖|慈善家|篮筐加了盖|今天和篮筐有仇|打板打到计分器|' +
  '建议多传少投|建议下场歇歇|今天适合当裁判|今天适合拍视频|今天适合吃瓜|替补席守护神|' +
  '名场面制造机|喜剧人本色|抽象派打法|行为艺术|整活大师|节目效果拉满|笑死全场|欢乐喜剧人|' +
  '说好减肥结果更重了|弹跳高度一张纸|火柴盒弹跳|地板流天花板|颠投艺术家|推铅球投篮|' +
  '开局猛如虎|五分钟后变病猫|热身投篮百分百|一打比赛全打铁|训练赛战神|正赛隐身侠|' +
  '裁判今天针对我|这球绝对犯规了|嘴强王者|场边战术大师|理论派巨星|PPT篮球专家|键盘战神|' +
  '离谱失误名场面|传球直接出界|发球失误阴影|罚球三不沾|空位犹豫就打铁|强投反而蒙进|' +
  '快攻三打一没进|无人防守上丢|扣篮被篮筐盖帽|被大爷背打教做人|防空气防得真好|漏人专业户';

const RAW_NEUTRAL_CORE =
  '中规中矩|功过相抵|正常发挥|及格线水准|有亮点有失误|神一场鬼一场|神经刀属性|看天吃饭|' +
  '上限极高下限也低|薛定谔的手感|开盲盒型球手|节奏还在找|热身慢热型|下半场才醒|越打越好|' +
  '数据体现不了作用|默默奉献型|蓝领气质|干脏活累活|存在感还可以|再果断一点就更好了|' +
  '多投点别犹豫|有机会就出手|多跟队友打挡拆|多往内线造杀伤|注意保护体力|别上头稳着打|' +
  '今天有点收着打|还没出全力|养生篮球|佛系打法|以球会友|重在参与|出汗第一|开心就好|' +
  '球风很实用|不花哨但管用|老派打法|复古中投|团队型选手|百搭拼图|跟谁都能配|不占球权|' +
  '防守很拼进攻随缘|进攻很猛防守随缘|攻强守弱|守强攻弱|偏科战神|特色鲜明|优缺点都很明显|' +
  '今天运气差了点|好几个涮框而出|就差一点点|手感回暖中|下次肯定准|继续保持状态|期待下一场|' +
  '园区老熟人|全勤标兵|约球必到|准时打卡|从不鸽人|约球房常客|赛后聚餐积极分子|夜宵队长|' +
  '护膝装备拉满|球鞋今天很帅|穿搭全场最佳|造型十分球技看天|装备党领袖|仪式感拉满|' +
  '对抗很有劲|身体素质真好|胳膊真长|速度真快|第一步不慢|弹速可以|核心力量稳|下盘很扎|' +
  '情绪很稳定|球品极佳|打球干净|从不恶意犯规|主动承认犯规|园区模范球手|气质这块拿捏了|' +
  '今天被重点照顾了|对面一直包夹你|没拿到多少球权|战术地位有待提高|球权再多点能爆|' +
  '适合打半场|适合打全场|3v3节奏大师|5v5体系球员|单挑很强|打配合更强|挡拆好搭档';

// 仅保留家喻户晓的传奇球星梗（严禁出现生僻/冷门球员姓名）
const PLAYER_ARCHETYPES_PRAISE = [
  '库里', '科比', '詹姆斯', '乔丹', '杜兰特', '欧文', '姚明', '奥尼尔',
];

const PLAYER_ARCHETYPES_ROAST: string[] = [];

// 场景 × 真实自然表达（紧扣园区野球场实战画面，顺口地道、方便球友直接开评）
const PRAISE_SCENARIO_PAIRS: Array<[string[], string[]]> = [
  [
    ['三分', '中投', '干拔', '后仰', '上篮', '抛投', '突破', '背打', '罚球', '快攻', '空切', '底角'],
    ['稳如老狗', '丝滑无比', '根本防不住', '抬手就有', '今天拉满了', '真叫一个准', '教科书级别', '梦回巅峰'],
  ],
  [
    ['首节', '次节', '末节', '加时', '关键时刻', '逆风局', '胶着时刻', '决胜球'],
    ['直接接管', '真靠得住', '一锤定音', '硬解拉满', '稳住军心', '带队起飞', '冷血收割', '毫无手软'],
  ],
  [
    ['单防', '协防', '护框', '补防', '抢断', '卡位', '追防', '联防'],
    ['铜墙铁壁', '密不透风', '意识顶级', '教科书示范', '让对手怀疑人生', '积极性拉满'],
  ],
  [
    ['传球', '挡拆', '分球', '策应', '组织', '视野'],
    ['太有灵性了', '像长了后眼', '喂到嘴边', '盘活全队', '大师级水准', '流畅得不像野球'],
  ],
  [
    ['持球', '无球', '反跑', '补篮', '掩护', '转换', '强打', '变向'],
    ['节奏太舒服了', '细节拉满', '威胁太大了', '越打越有自信', '让队友打得特轻松', '全场最稳一环'],
  ],
];

const ROAST_SCENARIO_PAIRS: Array<[string[], string[]]> = [
  [
    ['三分', '中投', '上篮', '空位', '罚球', '补篮', '快攻', '绝杀'],
    ['铁得离谱', '全靠砸筐', '差点砸穿篮板', '看得队友沉默', '建议加练1000个', '今天真没带准星'],
  ],
  [
    ['防守', '回防', '卡位', '换防', '补防', '站位'],
    ['纯眼神参与', '慢了半拍', '给对面开高速', '主打一个礼貌', '漏得干干净净', '在场边呼吸新鲜空气'],
  ],
  [
    ['运球', '传球', '出球', '单打', '假动作', '脚步'],
    ['有点抽象', '把自己晃晕了', '太粘球了哥', '给对面送礼', '节目效果爆炸', '五大囧素材+1'],
  ],
  [
    ['体能', '心肺', '体格', '速度', '弹跳'],
    ['五分钟报警', '已经开始叉腰', '急需功能饮料', '主打地板流', '重在参与出汗'],
  ],
  [
    ['接球', '发球', '突破', '终结', '配合', '选位'],
    ['今天有点迷', '差了点默契', '状态还没加载完', '下场得调整下', '全靠喜剧效果撑着'],
  ],
];

const NEUTRAL_SCENARIO_PAIRS: Array<[string[], string[]]> = [
  [
    ['上半场', '下半场', '开局', '中段', '收官阶段', '关键回合'],
    ['中规中矩', '有好球也有失误', '慢慢找回感觉', '节奏还能更稳', '可以再果断些', '看得出很想赢'],
  ],
  [
    ['今天', '这场', '本周', '刚才那局', '这波配合', '整体表现'],
    ['功过相抵', '给个及格分', '及格线之上', '差一口气封神', '比上次有进步', '稳定输出型', '主打一个开心', '约球氛围拉满'],
  ],
  [
    ['半场3v3', '全场5v5', '半场4v4', '单挑局', '约球局', '夜场球'],
    ['打得很舒服', '节奏很对味', '对抗强度够', '球品没得说', '默契越来越好', '下次继续约'],
  ],
];

// 虎扑社区 & 园区熟人高频短梗
const RAW_HUPU_MEMES_PRAISE =
  'JRs给打满分|这表现给10分都嫌少|虎扑评分必须9.8起步|评论区全体起立|把尊重打在公屏上|' +
  '给老哥磕一个|今天你是园区老大|请收下我的膝盖|打完这场身价暴涨|顶薪续约别放走|' +
  '园区全明星票王|谁赞成谁反对|这就是实力|硬实力说话|不服来单挑|球场大魔王|' +
  '手递手配合丝滑|高位策应一绝|底线反跑漂亮|借掩护干拔太帅|强侧转移弱侧绝了|球场空间拉满|' +
  '今天准得像开了挂|物理外挂实锤|篮筐跟你有默契|怎么扔怎么有|随便扔都进|神仙球频出|' +
  '防守端一夫当关|进攻端万夫莫开|攻防两把抓|场上最亮眼的仔|今天主角剧本|MVP实锤|' +
  '稳健得像十年老将|关键球不手软|越关键越敢打|大场面不脚软|心理素质过硬|真核表现|' +
  '这球风我太爱了|看着就赏心悦目|野球场清流|又准又稳又无私|下场我要跟你一队|' +
  '谁选到你谁赢一半|分组自带胜率加成|园区胜率保障|赢球密码|自带冠军基因|带飞全场|' +
  '今天把对面打服了|对面换了三个人防不住|点名军训全场|错位单打太轻松|大打小太稳|小打大太快|' +
  '脚步干净利落|护球稳如泰山|视野开阔得很|一传发动快攻绝了|长传精确制导|四分卫长传|' +
  '补篮意识真好|冲抢前场板太猛|二次进攻打得对面绝望|篮下脚步魔术师|小勾手无敌|' +
  '今天是来体验生活的吧|手感热得发烫|打法真赏心悦目|攻防两端都在扛|带队节奏太稳了|球风越看越舒服|' +
  '野球场顶级体验|可以直接打村BA决赛|野球场雇佣兵|降维打击太残忍|给对面留点面子吧';

const RAW_HUPU_MEMES_ROAST =
  'JRs给你留0.5分|这表现只能给呼吸权|评论区已经开始开会了|赛后会议主角|今晚开会第一项|' +
  '今天把篮筐砸得砰砰响|物业要来找你修篮筐了|篮筐：我到底做错了什么|打铁声传到隔壁小区|' +
  '今天是来给对面当卧底的|对面请你喝奶茶了吧|对面全队给你点赞|敌方MVP实锤|' +
  '球传出来啊哥|队友在底角站到感冒了|视野只剩篮筐方圆两米|单打上头警告|别顶着三个人投了|' +
  '这球进了我当场吃球|果然没进哈哈哈|意料之中的打铁|稳稳砸在篮脖子上|打板角度太刁钻|' +
  '今天适合去约饭不适合打球|打球一小时吹牛两小时|赛前放狠话赛后买矿泉水|水费AA你先付|' +
  '防守一步被过干净|给对面铺了红地毯|目送对面轻松上篮|礼貌防守代言人|社交距离防守|' +
  '今天体感温度零下十度|手感凉透了|暖手宝都救不了这手感|冰火两重天的冰|' +
  '开场三分钟申请下场|替补席VIP席位|板凳坐穿警告|体能分配有问题|一加速就断电|' +
  '失误比得分还多|助攻全送给对面了|黄油手今天涂了双层|接球像接烫手山芋|球自己跑了|' +
  '上篮放枪名场面|空篮不进真离谱|篮下终结随缘|近在咫尺偏偏不进|篮筐今天加了盖子|' +
  '别跟裁判较劲了|自己手感不好别怪风大|园区风速背锅|球气太足背锅|灯光太亮背锅|鞋底打滑背锅|' +
  '下次早点来热身|别迟到一上来就铁|今天主打陪伴|友情出演本场比赛|喜剧效果满分|' +
  '打得很好下次别这么打了|抽象派代表作|笑得我腹肌疼|今晚群里素材有了|截图发群里了';

const RAW_HUPU_MEMES_NEUTRAL =
  '中游水平稳扎稳打|有高光也有下饭|整体对得起票价|再稳一点就能上8分|差个关键球就9分了|' +
  '上半场铁下半场准|上半场准下半场累|高开低走有点可惜|低开高走越打越顺|慢热型选手|' +
  '球权给够能砍高分|无球跑位很勤快|防守态度值得肯定|拼劲十足值得点赞|态度10分命中率再练|' +
  '跟队友配合很有默契|打挡拆很有默契|适合当二当家|最佳僚机|靠谱的团队拼图|不拖后腿|' +
  '今天出汗到位了|打完正好去夜宵|球场老朋友|每周必见|氛围担当|情绪价值给满|' +
  '球风偏稳健|不抢戏不瞎打|该传传该投投|选择很合理|就是差了点运气|好几个球差一圈|' +
  '体能保持得不错|瘦了点速度更快了|最近练球见效了|投篮姿势顺眼多了|运球稳了不少|' +
  '下场咱们再分一队|下次换个场地打|半场打得很胶着|这局强度拉满|打得过瘾|期待周中再约|' +
  '评分给个友情分|熟人局手下留情|给个及格分鼓励下|先给个中等分看下场|潜力股继续加油|' +
  '防守可以进攻再大胆点|空位别犹豫直接拔|篮下强硬一点|多要球别客气|放开抡就完事了';

// 未评/暂无热评卡片底部精选引导语池（熟人球场调侃 + 悬念提问，严格零人名/零队名、去官话）
const RAW_UNRATED_CARD_PROMPTS =
  '今天是大腿带飞，还是纯来出汗的？|实话实说，这状态你给打几分？|' +
  '今天该吹爆还是该开会？先表个态|这波表现值几分？来定个基调|' +
  '手感滚烫还是铁声一片？留句锐评|刚打完趁热评，别光看着不说话|' +
  '今天算高光集锦，还是下饭素材？|这哥们今天到底准不准，说句实在话|' +
  '首评还空着呢，来抢第一个发言权|今晚赛后会议，先听听你的看法|' +
  '防得住吗？今天谁对位谁头疼？|真硬解还是真打铁，给个公道分|' +
  '全场最佳还是快乐喜剧人？你来定|刚才那几回合，不留句话说不过去吧|' +
  '今天适合夸上天，还是罚买矿泉水？|到底粘不粘球？熟人局说句大实话|' +
  '今天这表现，对得起这身装备吗？|攻防在线还是眼神防守？来评两句|' +
  '首评自带热度，今天怎么评价TA？|投篮包今天在线吗？留句现场战报|' +
  '关键球手软没？来给个真实分数|今天是降维打击，还是状态掉线？|' +
  '带飞队友还是反向输出？你说了算|这状态值不值满分？先来打个分|' +
  '刚下场汗还没干，快留句赛后锐评|今天最秀的一球，来帮大伙复盘下|' +
  '今天最离谱的一球，必须记录在案|别藏着了，给这位老熟人定个级|' +
  '球风硬不硬，今天的表现见分晓|今天体能条扛住了吗？来评一评|' +
  '是稳健核心，还是神一场鬼一场？|传球视野在线吗，还是眼里只有筐？|' +
  '今天篮筐像大海，还是加了铁盖？|热身很猛，正赛打得怎么样？|' +
  '今天在场上存在感拉满了吗？|打完球不点评等于白打，来一句|' +
  '这局强度这么大，给TA打几分合适？|评个友情分，还是按真实水平打？|' +
  '今天护框和篮板拼得够凶吗？|快攻反击跑起来没？说句公道话|' +
  '这手感和球商，今天能排全场第几？|防守端是铁闸，还是礼貌目送？|' +
  '刚才那波配合，值不值得吹一波？|末节顶住压力没？来写第一条热评|' +
  '今天打得够不够硬，评论区见真章|一球定胜负的时刻，你敢把球给TA吗？|' +
  '今天是纯养生局，还是拉满对抗？|这表现放到群里，能收获多少赞？|' +
  '球品和球技，今天分别给几分？|今天有没有打服对面？来留个言|' +
  '手感发烫还是冰凉，现场观众点评下|今天是隐身侠，还是关键大心脏？|' +
  '用一句话总结TA今天的球场发挥|还没人亮分呢，你来当第一位裁判|' +
  '今天失误多不多？熟人局不客气|下场还想不想跟TA分一队？说说理由|' +
  '今天这得分效率，够不够上热榜？|全场飞奔的劳模，还是场边气氛组？|' +
  '别光划走，给这场的发挥留句金句|今天哪一回合最让你拍案叫绝？|' +
  '是默默干脏活，还是主动接管比赛？|今天打完，该请客喝水还是收膝盖？|' +
  '这波节奏带得飞起，还是带偏了？|评论区第一把交椅空着，先评为敬';

interface TagBank {
  all: string[];
  praise: string[];
  roast: string[];
  neutral: string[];
  unratedPrompts: string[];
}

let cachedBank: TagBank | null = null;

function splitClean(raw: string): string[] {
  return raw
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
}

function buildTagBank(): TagBank {
  if (cachedBank) return cachedBank;

  const praiseSet = new Set<string>();
  const roastSet = new Set<string>();
  const neutralSet = new Set<string>();

  for (const t of splitClean(RAW_PRAISE_CORE)) praiseSet.add(t);
  for (const t of splitClean(RAW_HUPU_MEMES_PRAISE)) praiseSet.add(t);
  for (const name of PLAYER_ARCHETYPES_PRAISE) {
    praiseSet.add(`园区${name}`);
    praiseSet.add(`今天打得像${name}`);
    praiseSet.add(`${name}附体`);
  }
  for (const [subjects, predicates] of PRAISE_SCENARIO_PAIRS) {
    for (const s of subjects) {
      for (const p of predicates) {
        praiseSet.add(`${s}${p}`);
      }
    }
  }

  for (const t of splitClean(RAW_ROAST_CORE)) roastSet.add(t);
  for (const t of splitClean(RAW_HUPU_MEMES_ROAST)) roastSet.add(t);
  for (const name of PLAYER_ARCHETYPES_ROAST) {
    roastSet.add(`园区${name}`);
    roastSet.add(`今天致敬${name}`);
  }
  for (const [subjects, predicates] of ROAST_SCENARIO_PAIRS) {
    for (const s of subjects) {
      for (const p of predicates) {
        roastSet.add(`${s}${p}`);
      }
    }
  }

  for (const t of splitClean(RAW_NEUTRAL_CORE)) neutralSet.add(t);
  for (const t of splitClean(RAW_HUPU_MEMES_NEUTRAL)) neutralSet.add(t);
  for (const [subjects, predicates] of NEUTRAL_SCENARIO_PAIRS) {
    for (const s of subjects) {
      for (const p of predicates) {
        neutralSet.add(`${s}${p}`);
      }
    }
  }

  // Ensure cross-bucket uniqueness (praise > roast > neutral priority)
  for (const t of praiseSet) {
    roastSet.delete(t);
    neutralSet.delete(t);
  }
  for (const t of roastSet) {
    neutralSet.delete(t);
  }

  const praise = Array.from(praiseSet);
  const roast = Array.from(roastSet);
  const neutral = Array.from(neutralSet);
  const all = [...praise, ...roast, ...neutral];
  const unratedPrompts = Array.from(new Set(splitClean(RAW_UNRATED_CARD_PROMPTS)));

  cachedBank = { all, praise, roast, neutral, unratedPrompts };
  return cachedBank;
}

export interface DynamicCommentPromptOverlay {
  dateKey: string;
  praise: string[];
  roast: string[];
  neutral: string[];
  unratedPrompts: string[];
  styleTitles?: DailyStyleTitleBuckets;
  tagSentences?: Record<string, string>;
}

interface NormalizedDynamicBank {
  dateKey: string;
  praise: string[];
  roast: string[];
  neutral: string[];
  all: string[];
  unratedPrompts: string[];
  styleTitles: DailyStyleTitleBuckets;
  tagSentences: Record<string, string>;
}

let dynamicBank: NormalizedDynamicBank | null = null;

function cleanDynamicStrings(list: unknown, minLen: number, maxLen: number): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const item = raw.trim();
    if (item.length < minLen || item.length > maxLen) continue;
    if (seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

/**
 * 注入每日 0 点由 AI 生成的当日评论热词、引导语与热门称号覆盖层。
 * 传入 null 或空词包时自动回落至本地 1,000+ 静态词库与静态称号规则。
 */
export function setDynamicCommentPromptPack(pack: DynamicCommentPromptOverlay | null): void {
  if (!pack) {
    dynamicBank = null;
    return;
  }

  const praise = cleanDynamicStrings(pack.praise, 2, 24);
  const praiseSet = new Set(praise);
  const roast = cleanDynamicStrings(pack.roast, 2, 24).filter((t) => !praiseSet.has(t));
  const roastSet = new Set(roast);
  const neutral = cleanDynamicStrings(pack.neutral, 2, 24).filter(
    (t) => !praiseSet.has(t) && !roastSet.has(t),
  );
  const all = [...praise, ...roast, ...neutral];
  const unratedPrompts = cleanDynamicStrings(pack.unratedPrompts, 6, 36);

  // 清洗当日热门称号（2-8 字符去重，跨桶优先级 elite > roast > hype）
  const titleElite = cleanDynamicStrings(pack.styleTitles?.elite, 2, 8);
  const titleEliteSet = new Set(titleElite);
  const titleRoast = cleanDynamicStrings(pack.styleTitles?.roast, 2, 8).filter(
    (t) => !titleEliteSet.has(t),
  );
  const titleRoastSet = new Set(titleRoast);
  const titleHype = cleanDynamicStrings(pack.styleTitles?.hype, 2, 8).filter(
    (t) => !titleEliteSet.has(t) && !titleRoastSet.has(t),
  );
  const totalTitles = titleElite.length + titleRoast.length + titleHype.length;

  if (all.length === 0 && unratedPrompts.length === 0 && totalTitles === 0) {
    dynamicBank = null;
    return;
  }

  const tagSentences: Record<string, string> = {};
  if (pack.tagSentences && typeof pack.tagSentences === 'object') {
    for (const [rawTag, rawSentence] of Object.entries(pack.tagSentences)) {
      const k = typeof rawTag === 'string' ? rawTag.trim() : '';
      const v = typeof rawSentence === 'string' ? rawSentence.trim() : '';
      if (k.length >= 2 && k.length <= 24 && v.length >= 10 && v.length <= 80 && v !== k) {
        tagSentences[k] = v;
      }
    }
  }

  dynamicBank = {
    dateKey: typeof pack.dateKey === 'string' ? pack.dateKey : '',
    praise,
    roast,
    neutral,
    all,
    unratedPrompts,
    styleTitles: {
      elite: titleElite,
      roast: titleRoast,
      hype: titleHype,
    },
    tagSentences,
  };
}

export function getDynamicCommentPromptPack(): NormalizedDynamicBank | null {
  return dynamicBank;
}

export function getHotCommentTagBank(): TagBank {
  return buildTagBank();
}

function sampleFromPool(
  pool: string[],
  count: number,
  exclude: Set<string>,
  rng: () => number,
  allowFallbackToExcluded = true,
): string[] {
  if (count <= 0 || pool.length === 0) return [];
  const candidates = pool.filter((item) => !exclude.has(item));
  const pickRandom = (source: string[], limit: number): string[] => {
    const copy = [...source];
    const take = Math.min(limit, copy.length);
    const out: string[] = [];
    // O(k) partial Fisher-Yates shuffle
    for (let i = 0; i < take; i++) {
      const j = i + Math.floor(rng() * (copy.length - i));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
      out.push(copy[i]);
      exclude.add(copy[i]);
    }
    return out;
  };

  if (!allowFallbackToExcluded) {
    return pickRandom(candidates, count);
  }
  if (candidates.length >= count) {
    return pickRandom(candidates, count);
  }

  const picked = pickRandom(candidates, count);
  const remaining = count - picked.length;
  if (remaining > 0) {
    const pickedSet = new Set(picked);
    const restPool = pool.filter((item) => !pickedSet.has(item));
    picked.push(...pickRandom(restPool, remaining));
  }
  return picked;
}

/**
 * 优先从未出现过的 AI 当日热词池抽取，不足时无缝由本地 1,000+ 静态热词库补位。
 */
function sampleWithAiPriority(
  aiPool: string[],
  localPool: string[],
  count: number,
  exclude: Set<string>,
  rng: () => number,
): string[] {
  if (count <= 0) return [];
  const pickedFromAi =
    aiPool.length > 0 ? sampleFromPool(aiPool, count, exclude, rng, false) : [];
  const remaining = count - pickedFromAi.length;
  if (remaining <= 0) return pickedFromAi;
  const paddedFromLocal = sampleFromPool(localPool, remaining, exclude, rng, true);
  return [...pickedFromAi, ...paddedFromLocal];
}

/**
 * 从「当日 AI 热词 + 1,000+ 本地热词库」中随机抽取指定数量不重复标签：
 * - 优先出当日 AI 新鲜热词，换完后自动无缝衔接本地 1,000+ 词库补位；
 * - 若传入当前所选星级（0–5），按分数微调情绪倾向（高分偏吹捧、低分偏善意玩梗），另一半保持全库随机惊喜；
 * - 支持传入已展示标签集合（exclude）避免重复。
 */
export function sampleHotCommentTags(options?: {
  count?: number;
  stars?: number | null;
  exclude?: Iterable<string>;
  rng?: () => number;
}): string[] {
  const bank = buildTagBank();
  const ai = dynamicBank;
  const count = Math.max(1, Math.min(20, options?.count ?? 8));
  const rng = options?.rng ?? Math.random;
  const exclude = new Set<string>(options?.exclude ?? []);
  const stars = options?.stars;

  let result: string[] = [];
  if (typeof stars === 'number' && Number.isFinite(stars)) {
    const hupuScore = Math.round(stars * 2);
    if (hupuScore >= 8) {
      const moodCount = Math.ceil(count * 0.62);
      result = [
        ...sampleWithAiPriority(ai?.praise ?? [], bank.praise, moodCount, exclude, rng),
        ...sampleWithAiPriority(ai?.all ?? [], bank.all, count - moodCount, exclude, rng),
      ];
    } else if (hupuScore <= 4) {
      const moodCount = Math.ceil(count * 0.62);
      result = [
        ...sampleWithAiPriority(ai?.roast ?? [], bank.roast, moodCount, exclude, rng),
        ...sampleWithAiPriority(ai?.all ?? [], bank.all, count - moodCount, exclude, rng),
      ];
    } else {
      const neutralCount = Math.ceil(count * 0.5);
      result = [
        ...sampleWithAiPriority(ai?.neutral ?? [], bank.neutral, neutralCount, exclude, rng),
        ...sampleWithAiPriority(ai?.all ?? [], bank.all, count - neutralCount, exclude, rng),
      ];
    }
  } else {
    result = sampleWithAiPriority(ai?.all ?? [], bank.all, count, exclude, rng);
  }

  // Light final shuffle so mood-biased & wild tags interleave naturally
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }
  return result;
}

function resolveTagMoodFromBanks(tag: string): TagMood | undefined {
  if (dynamicBank) {
    if (dynamicBank.roast.includes(tag)) return 'roast';
    if (dynamicBank.praise.includes(tag)) return 'praise';
    if (dynamicBank.neutral.includes(tag)) return 'neutral';
  }
  const bank = buildTagBank();
  if (bank.roast.includes(tag)) return 'roast';
  if (bank.praise.includes(tag)) return 'praise';
  if (bank.neutral.includes(tag)) return 'neutral';
  return undefined;
}

/**
 * 点击评论输入框上方快捷热词后，自动匹配对应情绪池（当日 AI 词包 + 本地词库）并展开为完整虎扑风一句话锐评。
 */
export function expandHotCommentTagToSentence(
  tag: string,
  options?: ExpandTagSentenceOptions,
): string {
  const cleanTag = tag.trim();
  if (!cleanTag) return '';
  const detectedMood = options?.mood ?? resolveTagMoodFromBanks(cleanTag);
  const customSentence = options?.customSentence ?? dynamicBank?.tagSentences?.[cleanTag] ?? null;
  return expandHupuSentenceCore(cleanTag, {
    ...options,
    mood: detectedMood,
    customSentence,
  });
}

function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  return hash;
}

function deterministicShufflePool(items: readonly string[], seed: string): string[] {
  const copy = [...items];
  let state = hashSeed(seed);
  const nextRand = (): number => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * 为暂无评论/未评分球员卡片生成稳定的单卡引导语（纯本地精选词库，零人名/零队名）
 */
export function getUnratedCardPrompt(playerId: string, seedSalt = ''): string {
  const pool = buildTagBank().unratedPrompts;
  const hash = hashSeed(`${playerId}::${seedSalt}`);
  return pool[hash % pool.length] ?? '今天是大腿带飞，还是纯来出汗的？';
}

/**
 * 为整页球员列表分配互不重复的卡片底部引导语：
 * - 基于 seedSalt（如当日日期）对本地精选词库做确定性洗牌，每日自然轮换；
 * - 按规范排序后的 playerId 顺序逐一分配，确保搜索/排序变化时每张卡片文案稳定且同页绝不重复（64 人内 0 重复）。
 */
export function deriveUnratedCardPromptMap(
  playerIds: readonly string[],
  seedSalt = '',
): Record<string, string> {
  const pool = buildTagBank().unratedPrompts;
  if (pool.length === 0 || playerIds.length === 0) return {};

  const uniqueSortedIds = Array.from(new Set(playerIds)).sort((a, b) => a.localeCompare(b));
  const shuffled = deterministicShufflePool(pool, `unrated-prompts::${seedSalt}`);
  const result: Record<string, string> = {};

  for (let i = 0; i < uniqueSortedIds.length; i++) {
    const id = uniqueSortedIds[i];
    if (i < shuffled.length) {
      result[id] = shuffled[i];
    } else {
      const round = Math.floor(i / shuffled.length);
      const roundPool = deterministicShufflePool(pool, `unrated-prompts::${seedSalt}::r${round}`);
      result[id] = roundPool[i % roundPool.length];
    }
  }

  return result;
}

/**
 * 为评论输入框 placeholder 复用纯本地精选引导语池（零人名/零队名，按日轮换）
 */
export function getCommentInputPlaceholder(playerId: string, seedSalt = ''): string {
  const pool = buildTagBank().unratedPrompts;
  const hash = hashSeed(`${playerId}::composer::${seedSalt}`);
  return pool[hash % pool.length] ?? '实话实说，这状态你给打几分？';
}

// ============================================================================
// 2. 虎扑一致逻辑的动态球风称号（NBA / CBA / 虎扑热词）
//    核心原则：不是每个球手都有！仅对表现突出、低分梗点或热议球手颁发
// ============================================================================

const ELITE_TITLES = [
  '神射手',
  '园区MVP',
  '人类精华',
  '关键先生',
  '降维打击',
  '超巨表现',
  '得分机器',
  '攻防一体',
  '大心脏',
  '全明星级',
  '末节之王',
  '园区库里',
  '冷血杀手',
  '绝杀之王',
  '球场大魔王',
  '无解干拔',
  '三分雨神',
  '满分答卷',
  'FMVP级',
  '单核带队',
  '救世主',
  '园区天花板',
  '今日最强',
  '定海神针',
  '满级炸鱼',
  '园区科比',
  '园区乔丹',
  '园区老詹',
  '中投大师',
  '突破尖刀',
  '单挑之王',
  '快攻引擎',
  '禁区战神',
  '后仰大师',
  '丝滑终结',
  '外线核武',
  '得分尖兵',
  '逆转英雄',
  '全能核心',
  '球场引擎',
  '造杀伤王',
  '挡拆大师',
  '空切鬼才',
  '关键硬汉',
  '球场魔术师',
  '死神降临',
  '无解硬解',
  '统治全场',
  '球场战神',
  '步行街满分',
] as const;

const HIGH_STANDOUT_TITLES = [
  '核心大腿',
  '稳定输出',
  '外线杀手',
  '全能战士',
  '最佳第六人',
  '球场指挥官',
  '大场面先生',
  '3D极品',
  '防守大闸',
  'DPOY级',
  '外线铁闸',
  '控场大师',
  '篮板怪兽',
  '禁区霸主',
  '篮板痴汉',
  '护框神兽',
  '外线炮台',
  '底角狙击手',
  '微波炉射手',
  '体力怪',
  '拼命三郎',
  '球场铁人',
  '节奏大师',
  '脚踝终结者',
  '喂饼大师',
  '团队大脑',
  '冠军拼图',
  '赢球密码',
  '中投靓仔',
  '抢断机器',
] as const;

const ROAST_TITLES = [
  '呼吸权警告',
  '打铁匠',
  '寒冰射手',
  '对面第六人',
  '传球键失灵',
  '喜剧人本色',
  '钢铁厂厂长',
  '礼貌防守',
  '黄油手大王',
  '五大囧常客',
  '早退买水',
  '敌方MVP',
] as const;

const HYPE_TITLES = [
  '话题焦点',
  '园区顶流',
  '热议主角',
  '流量密码',
  '评论区常客',
  '赛后会议王',
  '争议风暴眼',
  '步行街热搜',
] as const;

export interface StaticStyleTitleBank {
  elite: string[];
  roast: string[];
  hype: string[];
  all: string[];
}

export function getStaticStyleTitleBank(): StaticStyleTitleBank {
  const elite = [...ELITE_TITLES, ...HIGH_STANDOUT_TITLES];
  const roast = [...ROAST_TITLES];
  const hype = [...HYPE_TITLES];
  return {
    elite,
    roast,
    hype,
    all: [...elite, ...roast, ...hype],
  };
}

const KEYWORD_TITLE_RULES: Array<{
  pattern: RegExp;
  minScore?: number;
  maxScore?: number;
  titles: readonly string[];
  tone: PlayerStyleTitle['tone'];
}> = [
  {
    pattern: /神准|三分|神射手|库里|汤普森|干拔|炮台|狙击|投篮/,
    minScore: 7.8,
    titles: ['神射手', '园区库里', '外线炮台'],
    tone: 'elite',
  },
  {
    pattern: /防守|大闸|铁血|盖帽|大帽|抢断|锁死|护框|联防|禁飞区/,
    minScore: 7.5,
    titles: ['防守大闸', 'DPOY级', '外线铁闸'],
    tone: 'elite',
  },
  {
    pattern: /好传|视野|组织|助攻|传球|约基奇|保罗|指挥官|控场|喂饼/,
    minScore: 7.5,
    titles: ['球场指挥官', '团队大脑', '控场大师'],
    tone: 'elite',
  },
  {
    pattern: /篮板|内线|前场板|卡位|罗德曼|樱木|禁区/,
    minScore: 7.5,
    titles: ['篮板怪兽', '禁区霸主', '篮板痴汉'],
    tone: 'elite',
  },
  {
    pattern: /绝杀|关键|大心脏|末节|救世主|硬解|翻盘/,
    minScore: 8.0,
    titles: ['关键先生', '末节之王', '大心脏'],
    tone: 'elite',
  },
  {
    pattern: /体力|跑不死|铁人|永动机|拼命|冲抢/,
    minScore: 7.5,
    titles: ['体力怪', '拼命三郎'],
    tone: 'elite',
  },
  {
    pattern: /铁匠|打铁|呼吸权|卧底|寒冰|三不沾|犯罪|拉胯|粘球|买水/,
    maxScore: 5.8,
    titles: ['打铁匠', '呼吸权警告', '寒冰射手', '对面第六人'],
    tone: 'roast',
  },
];

function hashStringDjb2(seed: string): number {
  let hash = 5381;
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) + hash + seed.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function deterministicPickUnique(
  pools: readonly (readonly string[])[],
  seed: string,
  excludeLabels?: ReadonlySet<string>,
): string | null {
  let fallbackLabel: string | null = null;

  for (let pIdx = 0; pIdx < pools.length; pIdx++) {
    const pool = pools[pIdx];
    if (!pool || pool.length === 0) continue;

    const startIdx = hashStringDjb2(pIdx === 0 ? seed : `${seed}#${pIdx}`) % pool.length;
    if (fallbackLabel === null) {
      fallbackLabel = pool[startIdx];
    }

    if (!excludeLabels || excludeLabels.size === 0) {
      return pool[startIdx];
    }

    for (let offset = 0; offset < pool.length; offset++) {
      const candidate = pool[(startIdx + offset) % pool.length];
      if (!excludeLabels.has(candidate.toLowerCase())) {
        return candidate;
      }
    }
  }

  return fallbackLabel;
}

type StyleTitlePlayerInput = Pick<
  PlayerSummary,
  'id' | 'averageScore' | 'ratingCount' | 'commentCount' | 'heatScore' | 'topComment'
>;

interface ResolvedStyleTitleCandidates {
  tone: PlayerStyleTitle['tone'];
  pools: readonly (readonly string[])[];
  seed: string;
}

function resolvePlayerStyleTitleCandidates(
  player: StyleTitlePlayerInput,
  comments?: Pick<CommentRecord, 'content'>[],
  dateKey?: string,
): ResolvedStyleTitleCandidates | null {
  if (player.averageScore === null || player.ratingCount < 2) {
    return null;
  }

  const score = player.averageScore;
  const aiTitles = dynamicBank?.styleTitles;
  const hasAiTitles = Boolean(
    aiTitles &&
      (aiTitles.elite.length > 0 || aiTitles.roast.length > 0 || aiTitles.hype.length > 0),
  );

  if (hasAiTitles && aiTitles) {
    const effectiveDateKey = dateKey || dynamicBank?.dateKey || '';
    const dailySeed = `${player.id}-${Math.floor(score * 2)}-${effectiveDateKey}`;

    // 1. 高分封神档（>= 9.0 且 >= 2人评）
    if (score >= 9.0) {
      const pools =
        aiTitles.elite.length > 0
          ? [aiTitles.elite, ELITE_TITLES, HIGH_STANDOUT_TITLES]
          : [ELITE_TITLES, HIGH_STANDOUT_TITLES];
      return { tone: 'elite', pools, seed: dailySeed };
    }

    // 2. 亮眼主力档（>= 8.3 且 >= 3人评）
    if (score >= 8.3 && player.ratingCount >= 3) {
      const pools =
        aiTitles.elite.length > 0
          ? [aiTitles.elite, HIGH_STANDOUT_TITLES, ELITE_TITLES]
          : [HIGH_STANDOUT_TITLES, ELITE_TITLES];
      return { tone: 'elite', pools, seed: dailySeed };
    }

    // 3. 低分调侃档（<= 4.8 且 >= 2人评）
    if (score <= 4.8) {
      const pools =
        aiTitles.roast.length > 0 ? [aiTitles.roast, ROAST_TITLES] : [ROAST_TITLES];
      return { tone: 'roast', pools, seed: dailySeed };
    }

    // 4. 高热议焦点档（中游分数但评论极多）
    if (player.commentCount >= 6 && player.ratingCount >= 3) {
      const pools = aiTitles.hype.length > 0 ? [aiTitles.hype, HYPE_TITLES] : [HYPE_TITLES];
      return { tone: 'hype', pools, seed: dailySeed };
    }

    // 中段常规分数不颁发称号
    return null;
  }

  const seed = `${player.id}-${Math.floor(score * 2)}`;

  // 1. 优先结合球手热评关键词（如有人夸神准/大闸/组织/绝杀或吐槽打铁/呼吸权）
  const combinedText = [
    player.topComment?.content ?? '',
    ...(comments ? comments.slice(0, 6).map((c) => c.content) : []),
  ]
    .join(' ')
    .trim();

  if (combinedText) {
    for (const rule of KEYWORD_TITLE_RULES) {
      if (rule.minScore !== undefined && score < rule.minScore) continue;
      if (rule.maxScore !== undefined && score > rule.maxScore) continue;
      if (rule.pattern.test(combinedText)) {
        const overflowPools =
          rule.tone === 'elite'
            ? [rule.titles, ELITE_TITLES, HIGH_STANDOUT_TITLES]
            : rule.tone === 'roast'
              ? [rule.titles, ROAST_TITLES]
              : [rule.titles, HYPE_TITLES];
        return { tone: rule.tone, pools: overflowPools, seed };
      }
    }
  }

  // 2. 高分封神档（>= 9.0 且 >= 2人评）
  if (score >= 9.0) {
    return { tone: 'elite', pools: [ELITE_TITLES, HIGH_STANDOUT_TITLES], seed };
  }

  // 3. 亮眼主力档（>= 8.3 且 >= 3人评）
  if (score >= 8.3 && player.ratingCount >= 3) {
    return { tone: 'elite', pools: [HIGH_STANDOUT_TITLES, ELITE_TITLES], seed };
  }

  // 4. 低分调侃档（<= 4.8 且 >= 2人评）
  if (score <= 4.8) {
    return { tone: 'roast', pools: [ROAST_TITLES], seed };
  }

  // 5. 高热议焦点档（中游分数但评论极多）
  if (player.commentCount >= 6 && player.ratingCount >= 3) {
    return { tone: 'hype', pools: [HYPE_TITLES], seed };
  }

  // 常规中段分数（例如 6.7 分）不展示称号，与虎扑图3完全一致
  return null;
}

/**
 * 严格遵循虎扑逻辑：
 * - 未达到最低评分样本（<2次评分）或中庸常规发挥（4.9–8.2分且无鲜明热评特征/极高热议度）不颁发称号（返回 null）；
 * - 当当日 AI 热门称号有效时，按虎扑精选门槛优先发放当日联网热梗称号，seed 混入 dateKey 实现同日一致、次日换新；
 * - 无 AI 称号时 100% 沿用本地静态库与关键词规则；
 * - 可传入 excludeLabels 避开已被其他球手占用的称号。
 */
export function derivePlayerStyleTitle(
  player: StyleTitlePlayerInput,
  comments?: Pick<CommentRecord, 'content'>[],
  dateKey?: string,
  excludeLabels?: ReadonlySet<string>,
): PlayerStyleTitle | null {
  const resolved = resolvePlayerStyleTitleCandidates(player, comments, dateKey);
  if (!resolved) return null;
  const label = deterministicPickUnique(resolved.pools, resolved.seed, excludeLabels);
  if (!label) return null;
  return { label, tone: resolved.tone };
}

/**
 * 为整份球手名单统一分配不重复的球风称号（同榜尽量不撞称号）：
 * - 按稳定优先级（热度 > 评分人数 > ID）排序分配，确保搜索筛选、切换榜单与分享海报完全一致；
 * - 优先取各自候选池内未被占用的称号，撞车时自动顺延至同档其他未占用称号；
 * - 仅当同档称号池全部耗尽时才允许复用，避免应有称号的球手被清空。
 */
export function derivePlayerStyleTitleMap(
  players: readonly StyleTitlePlayerInput[],
  commentsByPlayer?: Record<string, Pick<CommentRecord, 'content'>[]>,
  dateKey?: string,
): Record<string, PlayerStyleTitle | null> {
  const ordered = [...players].sort((a, b) => {
    if (b.heatScore !== a.heatScore) return b.heatScore - a.heatScore;
    if (b.ratingCount !== a.ratingCount) return b.ratingCount - a.ratingCount;
    return a.id.localeCompare(b.id);
  });

  const usedLabels = new Set<string>();
  const result: Record<string, PlayerStyleTitle | null> = {};

  for (const player of ordered) {
    const resolved = resolvePlayerStyleTitleCandidates(
      player,
      commentsByPlayer?.[player.id],
      dateKey,
    );
    if (!resolved) {
      result[player.id] = null;
      continue;
    }
    const label = deterministicPickUnique(resolved.pools, resolved.seed, usedLabels);
    if (!label) {
      result[player.id] = null;
      continue;
    }
    usedLabels.add(label.toLowerCase());
    result[player.id] = { label, tone: resolved.tone };
  }

  return result;
}

const RECENT_ENDED_WINDOW_MS = 4 * 60 * 60 * 1000;
const FALLBACK_MATCH_DURATION_MS = 2 * 60 * 60 * 1000;

/**
 * 一次性聚合所有球手的本周篮球局实时状态（仅统计篮球局，排除约饭房）：
 * 优先级：热战中 > 今日有局 > 刚打完(4小时内) > 本周X场
 */
export function derivePlayerRoomStatusMap(
  rooms: MatchRoom[] = [],
  roomHistory: MatchRoom[] = [],
  currentDate: string = getShanghaiDateKey(),
  nowMs: number = Date.now(),
): Record<string, PlayerCardMetaItem> {
  const uniqueRooms = new Map<string, MatchRoom>();
  for (const room of rooms) uniqueRooms.set(room.id, room);
  for (const room of roomHistory) {
    if (!uniqueRooms.has(room.id)) uniqueRooms.set(room.id, room);
  }

  const currentWeekKey = getShanghaiWeekKeyFromDateKey(currentDate);
  const statsByPlayer = new Map<
    string,
    {
      isPlaying: boolean;
      hasTodayUpcoming: boolean;
      hasJustEnded: boolean;
      weeklyEndedCount: number;
    }
  >();

  const ensureStat = (userId: string) => {
    let entry = statsByPlayer.get(userId);
    if (!entry) {
      entry = {
        isPlaying: false,
        hasTodayUpcoming: false,
        hasJustEnded: false,
        weeklyEndedCount: 0,
      };
      statsByPlayer.set(userId, entry);
    }
    return entry;
  };

  const nowDate = new Date(nowMs);
  for (const room of uniqueRooms.values()) {
    if (isDiningRoom(room)) continue;

    const memberIds = new Set<string>();
    for (const m of getRoomAllStarterMembers(room)) memberIds.add(m.userId);
    for (const m of room.bench) memberIds.add(m.userId);
    if (memberIds.size === 0) continue;

    const displayState = getRoomDisplayState(room, nowDate);
    if (displayState === 'playing') {
      for (const id of memberIds) ensureStat(id).isPlaying = true;
      continue;
    }

    if (displayState === 'waiting' || displayState === 'full') {
      const refIso = room.scheduledAt || room.createdAt;
      const refDate = new Date(refIso);
      if (Number.isFinite(refDate.getTime()) && getShanghaiDateKey(refDate) === currentDate) {
        for (const id of memberIds) ensureStat(id).hasTodayUpcoming = true;
      }
      continue;
    }

    if (displayState === 'ended') {
      const endMs = (() => {
        if (room.endedAt) {
          const parsed = Date.parse(room.endedAt);
          if (Number.isFinite(parsed)) return parsed;
        }
        const startIso = room.startedAt || room.scheduledAt || room.createdAt;
        const parsedStart = Date.parse(startIso);
        return Number.isFinite(parsedStart)
          ? parsedStart + FALLBACK_MATCH_DURATION_MS
          : nowMs;
      })();

      const isJustEnded =
        nowMs - endMs >= -5 * 60 * 1000 && nowMs - endMs <= RECENT_ENDED_WINDOW_MS;
      const endDateKey = getShanghaiDateKey(new Date(endMs));
      const isThisWeek = getShanghaiWeekKeyFromDateKey(endDateKey) === currentWeekKey;

      for (const id of memberIds) {
        const stat = ensureStat(id);
        if (isJustEnded) stat.hasJustEnded = true;
        if (isThisWeek) stat.weeklyEndedCount += 1;
      }
    }
  }

  const result: Record<string, PlayerCardMetaItem> = {};
  for (const [userId, stat] of statsByPlayer.entries()) {
    if (stat.isPlaying) {
      result[userId] = { text: '热战中', tone: 'live' };
    } else if (stat.hasTodayUpcoming) {
      result[userId] = { text: '今日有局', tone: 'upcoming' };
    } else if (stat.hasJustEnded) {
      result[userId] = { text: '刚打完', tone: 'recent' };
    } else if (stat.weeklyEndedCount > 0) {
      result[userId] = { text: `本周${stat.weeklyEndedCount}场`, tone: 'default' };
    }
  }
  return result;
}

/**
 * 为评分列表卡片生成动态副标题候选列表（至少 3 项，热度始终放最后兜底）：
 * 优先级：球局状态 > 今日+N评 > 口碑信号(口碑两极/XX%五星/XX%一星) > N热评 > N亮 > 热度N
 */
export function derivePlayerCardMeta(
  player: Pick<
    PlayerSummary,
    'ratingCount' | 'todayRatingCount' | 'commentCount' | 'totalLikes' | 'heatScore' | 'starDistribution'
  >,
  roomStatus?: PlayerCardMetaItem | null,
): PlayerCardMetaItem[] {
  let sentimentTag: string | null = null;

  if (player.ratingCount >= 2 && player.starDistribution.length > 0) {
    const countByStar = new Map<number, number>();
    for (const item of player.starDistribution) {
      countByStar.set(item.stars, item.count);
    }
    const c5 = countByStar.get(5) ?? 0;
    const c4 = countByStar.get(4) ?? 0;
    const c2 = countByStar.get(2) ?? 0;
    const c1 = countByStar.get(1) ?? 0;

    const fivePct = Math.round((c5 / player.ratingCount) * 100);
    const highPct = Math.round(((c5 + c4) / player.ratingCount) * 100);
    const lowPct = Math.round(((c1 + c2) / player.ratingCount) * 100);
    const onePct = Math.round((c1 / player.ratingCount) * 100);

    if (player.ratingCount >= 3 && highPct >= 30 && lowPct >= 30) {
      sentimentTag = '口碑两极';
    } else if (fivePct >= 60) {
      sentimentTag = `${fivePct}%五星`;
    } else if (onePct >= 50) {
      sentimentTag = `${onePct}%一星`;
    }
  }

  const items: PlayerCardMetaItem[] = [];
  if (roomStatus) items.push(roomStatus);
  if ((player.todayRatingCount ?? 0) > 0) {
    items.push({ text: `今日+${player.todayRatingCount}评` });
  }
  if (sentimentTag) items.push({ text: sentimentTag });
  if (player.commentCount > 0) items.push({ text: `${player.commentCount}热评` });
  if (player.totalLikes > 0) items.push({ text: `${player.totalLikes}亮` });

  // 保证加上最后的「热度N」后至少有 3 项候选
  if (items.length < 2 && player.commentCount === 0) {
    items.push({ text: '0热评' });
  }
  if (items.length < 2 && player.totalLikes === 0) {
    items.push({ text: '0亮' });
  }

  items.push({ text: `热度${player.heatScore}` });
  return items;
}

export type RatingHeroRoomSpotlightState = 'playing' | 'upcoming_today' | 'upcoming_later';

export interface RatingHeroRoomSpotlight {
  roomId: string;
  state: RatingHeroRoomSpotlightState;
  statusLabel: string;
  title: string;
  seatLabel: string;
  activeRoomCount: number;
}

const HERO_UPCOMING_COUNTDOWN_WINDOW_MS = 2 * 60 * 60 * 1000;

/**
 * 为首页评分顶部氛围卡片推导当前最值得关注的实时篮球球局（排除约饭房与已结束房）：
 * 优先级：热战中 > 今日即将开打（距开打最近优先）> 后续日期招募中（最早开打优先）
 */
export function deriveRatingHeroRoomSpotlight(
  rooms: MatchRoom[] = [],
  currentDate: string = getShanghaiDateKey(),
  nowMs: number = Date.now(),
): RatingHeroRoomSpotlight | null {
  if (!Array.isArray(rooms) || rooms.length === 0) return null;

  const nowDate = new Date(nowMs);
  const candidates: Array<{
    room: MatchRoom;
    displayState: ReturnType<typeof getRoomDisplayState>;
    priority: number;
    startMs: number;
    starterCount: number;
    totalStarterSlots: number;
    benchCount: number;
    isToday: boolean;
  }> = [];

  for (const room of rooms) {
    if (!room || isDiningRoom(room)) continue;
    const displayState = getRoomDisplayState(room, nowDate);
    if (displayState === 'ended') continue;

    const startMs = getRoomStartTimestampMs(room);
    const isPlaying = displayState === 'playing';
    const isToday = Number.isFinite(startMs) && getShanghaiDateKey(new Date(startMs)) === currentDate;
    const priority = isPlaying ? 0 : isToday ? 1 : 2;
    const starterCount = getRoomAllStarterMembers(room).length;
    const totalStarterSlots = getRoomTotalStarterSlots(room);
    const benchCount = Array.isArray(room.bench) ? room.bench.length : 0;

    candidates.push({
      room,
      displayState,
      priority,
      startMs,
      starterCount,
      totalStarterSlots,
      benchCount,
      isToday,
    });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    if (a.priority === 0) {
      const totalA = a.starterCount + a.benchCount;
      const totalB = b.starterCount + b.benchCount;
      if (totalB !== totalA) return totalB - totalA;
      return a.startMs - b.startMs;
    }
    if (a.startMs !== b.startMs) return a.startMs - b.startMs;
    return b.starterCount + b.benchCount - (a.starterCount + a.benchCount);
  });

  const top = candidates[0];
  const modeCfg = ROOM_MODE_CONFIGS[top.room.mode];
  const modeShort = modeCfg?.shortLabel ?? '';
  const rawTitle = top.room.title.trim();
  const baseTitle = rawTitle || modeCfg?.label || '园区球局';
  const title =
    modeShort && !baseTitle.toLowerCase().includes(modeShort.toLowerCase())
      ? `${modeShort} ${baseTitle}`
      : baseTitle;

  const isPlaying = top.displayState === 'playing';
  const state: RatingHeroRoomSpotlightState = isPlaying
    ? 'playing'
    : top.isToday
      ? 'upcoming_today'
      : 'upcoming_later';

  let statusLabel: string;
  if (isPlaying) {
    statusLabel = '热战中';
  } else {
    const msUntilStart = top.startMs - nowMs;
    if (msUntilStart > 0 && msUntilStart <= HERO_UPCOMING_COUNTDOWN_WINDOW_MS) {
      statusLabel = formatUpcomingCountdown(msUntilStart, '开打');
    } else {
      statusLabel = formatRoomScheduleLabel(top.room.scheduledAt || top.room.createdAt, nowDate);
    }
  }

  let seatLabel: string;
  if (isPlaying) {
    const totalJoined = top.starterCount + top.benchCount;
    seatLabel = totalJoined > 0 ? `${totalJoined}人在场` : '去围观';
  } else {
    const missing = Math.max(0, top.totalStarterSlots - top.starterCount);
    if (top.displayState === 'full' || missing === 0) {
      seatLabel =
        top.benchCount > 0
          ? `满员+${top.benchCount}替补`
          : `${top.starterCount}/${top.totalStarterSlots} 已满`;
    } else {
      seatLabel = `${top.starterCount}/${top.totalStarterSlots} 差${missing}人`;
    }
  }

  return {
    roomId: top.room.id,
    state,
    statusLabel,
    title,
    seatLabel,
    activeRoomCount: candidates.length,
  };
}

