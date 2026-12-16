/* News247 UI prototype. Mock content only: no server, and the browser is the only
   storage anything touches (a reader's saved list lives in localStorage). */
(function () {
  'use strict';

  /* ---------------------------------------------------------------- mock data */

  /* `ne` is what the reader sees when the bar is switched to Nepali. In the real product
     the desk's own translation would arrive with the payload; here the pairs are kept next
     to the English so the two versions cannot drift apart. */
  var ARTICLES = [
    {
      type: 'article', label: 'Opinion', cat: 'Politics', tags: ['breaking'],
      title: 'Kathmandu keeps paying for water it never receives',
      dek: 'Two decades of tariffs, three unfinished schemes, and no office that answers for the gap.',
      ne: { title: 'काठमाडौँले कहिल्यै नपाउने पानीको भुक्तानी गरिरहेको छ',
        dek: 'दशकौँदेखि महसुल, तीन अधुरा योजना, र त्यो फरकको जवाफ दिने कुनै कार्यालय छैन।' },
      author: 'R. Shrestha', when: '14 Dec 2026', mins: 6, views: 1240,
      href: 'article.html', img: 'tanker'
    },
    {
      type: 'article', label: 'Editorial', cat: 'Economics', tags: ['new'],
      title: 'A remittance economy should not need a permit to breathe',
      dek: 'The compliance bill reads like it was drafted by someone who never moved money home.',
      ne: { title: 'विप्रेषणको अर्थतन्त्रलाई बाँच्न परमिट चाहिँदैन',
        dek: 'यो अनुपालन विधेयक लेख्ने मानिसले कहिल्यै घरमा पैसा पठाएको छैन जस्तो देखिन्छ।' },
      author: 'News247 Desk', when: '13 Dec 2026', mins: 5, views: 861, href: 'article.html', img: 'airport'
    },
    {
      type: 'article', label: 'Commentary', cat: 'International', tags: ['latest'],
      title: 'Small states keep writing the rules they will not be asked to sign',
      dek: 'Three conferences, one sentence of leverage, and the cost of being polite about it.',
      ne: { title: 'साना राज्यले आफूलाई हस्ताक्षर गर्नै नभनेका नियम लेिरहेका छन्',
        dek: 'तीन सम्मेलन, एउटा वाक्यको दबाब, र त्यो शिष्टताको मूल्य।' },
      author: 'S. Maharjan', when: '12 Dec 2026', mins: 7, views: 512, href: 'article.html', img: 'paliment'
    },
    {
      type: 'article', label: 'Guest contribution', cat: 'Society', tags: [],
      sponsored: true,
      title: 'What a district hospital learns that a capital hospital never will',
      dek: 'A physician writes from the ward where the referral system actually ends.',
      ne: { title: 'जिल्ला अस्पतालले जे सिक्छ, केन्द्रको अस्पतालले कहिल्यै सिक्दैन',
        dek: 'रिफरल प्रणाली साँच्चै अल्झिने बटुवाबाट एक चिकित्सकको लेख।' },
      author: 'Dr. A. Gurung', when: '11 Dec 2026', mins: 8, views: 431, href: 'article.html', img: 'city'
    },
    {
      type: 'article', label: 'Opinion', cat: 'Society', tags: [],
      title: 'The school uniform debate is not about cloth',
      dek: 'It is about who pays for dignity in a household with no spare rupee.',
      ne: { title: 'विद्यालय पोसाकको बहस कपडाको बारेमा होइन',
        dek: 'एक रुपैयाँ पनि थप नभएको घरमा इज्जतको मूल्य कसरी तिर्ने भन्ने हो।' },
      author: 'P. Yadav', when: '10 Dec 2026', mins: 4, views: 980, href: 'article.html', img: 'exam'
    },
    {
      type: 'article', label: 'Opinion', cat: 'Politics', tags: [],
      title: 'Coalitions are not a policy. They are a delay.',
      dek: 'Every province has a budget line for a promise nobody can point to any more.',
      ne: { title: 'गठबन्धन नीति होइन, गठबन्धन भनेको ढिलाइ हो',
        dek: 'प्रत्येक प्रदेशमा त्यस्तो प्रतिबद्धताको बजेट छ जसको उदाहरण अब कसैले देखाउन सक्दैन।' },
      author: 'B. Thapa', when: '08 Dec 2026', mins: 6, views: 1512, href: 'article.html'
    , img: 'market'}
  ];

  var NEWS = [
    { type: 'news', label: 'News', cat: 'Politics', tags: ['breaking'], title: 'Parliament passes the local finance calendar for 2027/28',
      dek: 'The vote closed a session that had stalled twice on the same schedule clause.', when: '16 Dec 2026', href: 'news.html' , img: 'paliment',
      ne: { title: 'संसद्ले २०२७/२८ को स्थानीय वित्त क्यालेन्डर पार्यो',
        dek: 'एउटै तालिका बुँदामा दुई पटक अल्लिएको अधिवेशनको काम मतदानले टुङ्ग्यायो।' } },
    { type: 'news', label: 'News', cat: 'Economics', tags: ['new'], title: 'Himalayan Everest Air adds two weekly Biratnagar rotations',
      dek: 'The carrier says the extra seats answer domestic demand, not tourist season.', when: '16 Dec 2026', href: 'news.html' , img: 'airport',
      ne: { title: 'हिमालयन एभरेस्ट एयरले विराटनगरका दुई साप्ताहिक उडान थप्यो',
        dek: 'कम्पनी भन्छ, थप सिट आन्तरिक मागको जवाफ हो, पर्यटन मौसमको होइन।' } },
    { type: 'news', label: 'News', cat: 'Society', tags: [], title: 'Tribhuvan University sets March for the first semester exam',
      dek: 'Notice went to campuses on Tuesday; the academic calendar is still a month behind.', when: '15 Dec 2026', href: 'news.html' , img: 'exam',
      ne: { title: 'त्रिभुवन विश्वविद्यालयले पहिलो सेमेस्टरको परीक्षा मार्चमा तोक्यो',
        dek: 'मङ्गलबार क्याम्पसलाई सूचना गयो; शैक्षिक क्यालेन्डर अझै एक महिना पछाडि छ।' } },
    { type: 'news', label: 'News', cat: 'International', tags: ['latest'], title: 'Cross border power trade talks resume in Kathmandu',
      dek: 'Both sides want the transmission corridor surveyed before the dry season ends.', when: '15 Dec 2026', href: 'news.html' , img: 'valley',
      ne: { title: 'काठमाडौँमा सीपारित विद्युत् व्यापार वार्ता फेरि सुरु',
        dek: 'सुक्खा मौसम सकिन्छ भन्दाअघि प्रसारण गल्लोको सर्वेक्षण दुवै पक्ष चाहन्छन्।' } }
  ];

  var ARCHIVE = [
    { title: 'The census is a promise the map cannot keep', cat: 'Society', when: '18 Nov 2026', href: 'article.html',
      ne: { title: 'जनगणना त्यो प्रतिबद्धता हो जुन नक्साले पूरा गर्दैन' } },
    { title: 'Why the hydropower surplus keeps arriving late', cat: 'Economics', when: '29 Oct 2026', href: 'article.html',
      ne: { title: 'जलविद्युत्को अधिक उत्पादन किन सधँै ढिलो आउँछ' } },
    { title: 'A city that audits nothing will always need a rescue', cat: 'Politics', when: '07 Oct 2026', href: 'article.html',
      ne: { title: 'कुनै लेखापरीक्षण नगर्ने शहरलाई सधँै उद्धार चाहिन्छ' } },
    { title: 'The river that belongs to no ward', cat: 'Society', when: '22 Sep 2026', href: 'article.html',
      ne: { title: 'कुनै वडाको पनि नमानिने नदी' } }
  ];

  var CATS = ['Politics', 'Economics', 'International', 'Society'];
  var LABELS = ['Opinion', 'Editorial', 'Commentary', 'Guest contribution'];

  /* Demo creatives. Every one of them is a stand-in for what the ad server would
     return; nothing here is billed and no tracker runs. An advertiser's own wording is
     never translated: the label above it says who paid for the box. */
  function nativeAd() {
    return '<div class="adslot">' +
      '<p class="adtag"><i>' + ui('Ad') + '</i> ' + ui('Sponsored') + '</p>' +
      '<a class="ad-native" href="#" data-ad="a native unit, the shape Outbrain and Taboola sell to news sites.">' +
        '<span class="ph"><img src="assets/img/farm.jpg" alt="" loading="lazy" onerror="this.remove()"></span>' +
        '<span class="tx">' +
          '<span class="kicker-row"><span class="chip chip--sponsored">' + ui('Sponsored') + '</span><span class="cat">Terrace Coffee, Dhulikhel</span></span>' +
          '<h3>A coffee grown four hours from Kathmandu now reaches 40 shops</h3>' +
          '<p>' + ui('The desk takes no part in what an advertiser writes, and a paid card never carries an editorial label.') + '</p>' +
          '<span class="src">terracecoffee.com.np</span>' +
        '</span>' +
      '</a>' +
    '</div>';
  }

  /* A Nepali edition counts in its own numerals. A date left in Latin digits inside a Devanagari
     line reads as a copy-paste rather than as a translation. */
  var NE_DIGIT = ['०', '१', '२', '३', '४', '५', '६', '७', '८', '९'];
  var NE_MONTH = {
    Jan: 'जनवरी', Feb: 'फेब्रुअरी', Mar: 'मार्च', Apr: 'अप्रिल', May: 'मे', Jun: 'जुन',
    Jul: 'जुलाई', Aug: 'अगस्ट', Sep: 'सेप्टेम्बर', Oct: 'अक्टोबर', Nov: 'नोभेम्बर', Dec: 'डिसेम्बर'
  };

  function neNum(s) {
    if (LANG !== 'ne') return String(s);
    return String(s).replace(/[0-9]/g, function (d) { return NE_DIGIT[+d]; });
  }

  /* A bare figure gets its own pass: month tallies, view counts and read-time live in dozens of
     small nodes, and tagging each one would bury the copy under bookkeeping. */
  function neFig(s) {
    if (/^\d{1,2} [A-Za-z]{3,9} \d{4}$/.test(s)) return neDate(s);
    if (/^\d[\d.,]*$/.test(s)) return neNum(s);
    if (/^\d[\d.,]*k$/.test(s)) return neNum(s.slice(0, -1)) + ' हजार';
    if (/^\d[\d.,]*x$/i.test(s)) return neNum(s);
    return null;
  }

  function neDate(s) {
    if (LANG !== 'ne' || !s) return s;
    var m = /^(\d{1,2}) ([A-Za-z]{3,9}) (\d{4})$/.exec(String(s).trim());
    if (!m) return neNum(s);
    return neNum(m[1]) + ' ' + (NE_MONTH[m[2].slice(0, 3)] || m[2]) + ' ' + neNum(m[3]);
  }

  function fmtViews(n) {
    var s = n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k' : String(n);
    return LANG === 'ne' ? neNum(s).replace('k', ' हजार') : s;
  }

  /* ------------------------------------------------- language + theme state */

  var LANG = 'en';
  var THEME = 'light';
  var LANG_HOOKS = [];

  function onLang(fn) { LANG_HOOKS.push(fn); }

  /* Chrome strings the scripts write themselves. A word with no row here stays English
     rather than being guessed at on screen, so the gap is visible instead of wrong. */
  var NE = {
    /* nav + footer */
    'Home': 'गृहपृष्ठ', 'Latest': 'ताजा', 'Opinion': 'विचार', 'Archive': 'संग्रह',
    'Saved': 'सुरक्षित', 'About': 'हाम्रो बारेमा', 'Write for us': 'लेख पठाउनुहोस्',
    'Advertise': 'विज्ञापन', 'Menu': 'मेनु', 'Go': 'जानुहोस्',
    'Search articles, authors, subjects': 'लेख, लेखक र विषय खोज्नुहोस्', 'Search': 'खोज',
    'News247': 'News247',
    'About us': 'हाम्रो बारेमा', 'Editorial independence': 'सम्पादकीय स्वतन्त्रता',
    'Legal disclaimer': 'कानुनी अस्वीकरण', 'Contact': 'सम्पर्क', 'Sections': 'विभागहरू',
    'Latest news': 'ताजा समाचार', 'Saved articles': 'सुरक्षित लेखहरू', 'Contribute': 'योगदान',
    'Advertise with us': 'विज्ञापन दिनुहोस्', 'The article letter': 'लेख सूची',
    'Every opinion piece we publish, once in your inbox. Free, and you can leave at any time.':
      'प्रकाशित हरेक विचार लेख तपाईँको इन्बक्समा एक पटक। निःशुल्क, र जुनसुकै बेला छोड्न मिल्छ।',
    'Subscribe': 'सदस्यता लिनुहोस्',
    'News247 is an independent opinion publication with a daily news desk. Machine translation is offered for reader convenience; the language in which a piece was written is the one that stands.':
      'News247 दैनिक समाचार डेस्क भएको एक स्वतन्त्र विचार प्रकाशन हो। पाठकको सुविधाका लागि मेसिन अनुवाद दिइएको छ; कुन भाषामा लेख लेखियो त्यही नै मान्य हुन्छ।',

    /* card furniture */
    'Politics': 'राजनीति', 'Economics': 'अर्थतन्त्र', 'International': 'अन्तर्राष्ट्रिय', 'Society': 'समाज',
    'Editorial': 'सम्पादकीय', 'Commentary': 'टिप्पणी', 'Guest contribution': 'अतिथि लेख', 'News': 'समाचार',
    'breaking': 'ताजा', 'new': 'नयाँ', 'latest': 'पछिल्लो',
    'min': 'मिनेट', 'reads': 'पठन', 'Sponsored': 'प्रायोजित', 'Ad': 'विज्ञापन',
    'The desk takes no part in what an advertiser writes, and a paid card never carries an editorial label.':
      'विज्ञापनदाताले के लेख्छ भन्ने कुरामा डेस्कको संलग्नता हुँदैन, र पैसा लिइएको कार्डमा कहिल्यै सम्पादकीय लेबल राखिँदैन।',

    /* buttons, notes, empty states */
    'Read in Nepali': 'नेपालीमा पढ्नुहोस्', 'Read in English': 'अंग्रेजीमा पढ्नुहोस्',
    'Show the original': 'मूल पाठ हेर्नुहोस्', 'Original language': 'मूल भाषा',
    'Machine translation': 'मेसिन अनुवाद',
    'Save for later': 'पछि पढ्न सुरक्षित', 'Saved on this device': 'यही यन्त्रमा सुरक्षित',
    'Removed from your saved list.': 'सुरक्षित सूचीबाट हटाइयो।',
    'Saved on this device. No account needed.': 'यही यन्त्रमा सुरक्षित भयो। खाता चाहिँदैन।',
    'Check your inbox. Confirm once and the letter is yours.':
      'आफ्नो इन्बक्स हेर्नुहोस्। एक पटक पुष्टि गरेपछि सूची तपाईँको हो।',
    'Link copied.': 'लिंक प्रतिलिपि भयो।',
    'Your browser has no share sheet. Copy the link instead.':
      'तपाईँको ब्राउजरमा साझा सुविधा छैन। लिंक प्रतिलिपि गर्नुहोस्।',
    'This browser cannot receive site alerts. On an iPhone, add News247 to the Home Screen first.':
      'यो ब्राउजरले साइट सूचना लिन सक्दैन। आईफोनमा पहिले News247 होम स्क्रिनमा राख्नुहोस्।',
    'Alerts are on. Breaking pieces and the day\'s opinion will reach this device.':
      'सूचना चालु भयो। ताजा समाचार र दिनको विचार यसै यन्त्रमा आउनेछ।',
    'You said no. You can turn alerts on again from your browser settings.':
      'तपाईँले मान्नुभएन। ब्राउजर सेटिङबाट सूचना फेरि चालु गर्न सकिन्छ।',
    'The browser refused the request.': 'ब्राउजरले अनुरोध अस्वीकार गर्यो।',
    'Any author': 'कुनै पनि लेखक', 'Any subject': 'कुनै पनि विषय',
    'Dark': 'गहिरो', 'Light': 'हल्का', 'English': 'ENG',
    'More stories': 'अझै कथाहरू', 'Loading more': 'थप लोड हुँदैछ',
    'That is everything in this section for now.': 'अहिलेका लागि यो विभागको यति नै छ।',
    'Nothing under that word yet. Try an author, a subject, or a shorter phrase.':
      'त्यो शब्दमा अहिलेसम्म केही छैन। लेखक, विषय वा छोटो वाक्यांशले हेर्नुहोस्।',
    'result': 'नतिजा', 'results': 'नतिजा',
    'Nothing saved yet. Open any article and press':
      'अहिलेसम्म केही सुरक्षित छैन। कुनै पनि लेख खोलेर',
    'Save': 'सुरक्षित', 'The list lives on this device only, so no account and no email is asked for.':
      'सूची यही यन्त्रमा मात्र बस्छ, त्यसैले खाता वा इमेल सोधिँदैन।'
  };

  /* The filed pages carry whole paragraphs rather than labels. They ride the same table, matched
     against the exact wording on the page, so no sentence has to be written twice in the markup.
     The staff desk is kept out of this on purpose: it is a work tool, not a reader door. */
  var NE_FILE = {
    /* months, dates and counts */
    'January': 'जनवरी', 'February': 'फेब्रुअरी', 'March': 'मार्च', 'April': 'अप्रिल', 'May': 'मे',
    'June': 'जुन', 'July': 'जुलाई', 'August': 'अगस्ट', 'September': 'सेप्टेम्बर', 'October': 'अक्टोबर',
    'November': 'नोभेम्बर', 'December': 'डिसेम्बर',
    'December 2026': 'डिसेम्बर २०२६',
    '16 December': '१६ डिसेम्बर', '15 December': '१५ डिसेम्बर', '14 December': '१४ डिसेम्बर',
    '11 December': '११ डिसेम्बर',
    '16 Dec 2026': '१६ डिसेम्बर २०२६', '15 Dec 2026': '१५ डिसेम्बर २०२६',
    '14 Dec 2026': '१४ डिसेम्बर २०२६', '13 Dec 2026': '१३ डिसेम्बर २०२६',
    '11 Dec 2026': '११ डिसेम्बर २०२६', '10 Dec 2026': '१० डिसेम्बर २०२६',
    'New': 'नयाँ', '31 pieces': '३१ लेख', '24 pieces': '२४ लेख',
    'Breaking': 'ब्रेकिङ',
    'Switch to the light page': 'हल्का पृष्ठमा जानुहोस्',
    'Switch to the dark page': 'गहिरो पृष्ठमा जानुहोस्',
    'Photograph: Immanuelle, Wikimedia Commons (CC BY 4.0)':
      'फोटो: इमानुएल, विकिमिडिया कमन्स (CC BY 4.0)',
    'Slot 3. In article, below the story.': 'स्लट ३। लेखभित्र, कथाको तल।',
    'From the launch month': 'सुरुवाती महिनाबाट', 'Earlier in December': 'डिसेम्बरका अघिला लेखहरू',
    '1.2k reads': '१,२०० पटक पढिएको', '431 reads': '४३१ पटक पढिएको',
    'News247 desk': 'News247 डेस्क', 'Slot 3.': 'स्लट ३।', 'Slot 2.': 'स्लट २।', 'Slot 1.': 'स्लट १।',

    /* archive */
    'Find instead': 'यसको सट्टा खोज्नुहोस्',
    'Looking for a writer or a subject? Search covers articles, authors and keywords.':
      'लेखक वा विषय खोज्दैहुनुहुन्छ? खोजमा लेख, लेखक र शब्द सबै पर्छन्।',
    'Open search': 'खोज खोल्नुहोस्',
    'What the archive keeps': 'संग्रहमा के रहन्छ',
    'Opinion pieces': 'विचार लेख',
    'Labels: editorial, opinion, commentary, guest': 'लेबल: सम्पादकीय, विचार, टिप्पणी, अतिथि',
    'News items': 'समाचार',
    'No view count, no comments, one photograph': 'पठनसंख्या छैन, टिप्पणी छैन, एउटा फोटो',
    'Parliament passes the local finance calendar for 2027/28':
      'संसदले २०२७/२८ को स्थानीय वित्त क्यालेन्डर पारित गर्यो',
    'The vote closed a session that had stalled twice on the same schedule clause.':
      'उही तालिकाको बुँदामा दुईपटक अल्लिएको अधिवेशन यस मतसँगै अन्त्य भयो।',
    'Himalayan Everest Air adds two weekly Biratnagar rotations':
      'हिमालयन एभरेस्ट एयरले विराटनगरका हप्ताको दुई उडान थप्यो',
    'The carrier says the extra seats answer domestic demand, not tourist season.':
      'थप सिट आन्तरिक मागका लागि हुन्, पर्यटकीय सिजनका लागि होइन, कम्पनीले भन्छ।',
    'Kathmandu keeps paying for water it never receives':
      'काठमाडौंले कहिल्यै नपाउने पानीको शुल्क तिर्दैछ',
    'Two decades of tariffs, three unfinished schemes, and no office that answers for the gap.':
      'दुई दशकको शुल्क, तीन अधुरो योजना, र त्यो फरकको जवाफ दिने कुनै कार्यालय छैन।',
    'What a district hospital learns that a capital hospital never will':
      'जिल्ला अस्पतालले जे सिक्छ, केन्द्रको अस्पतालले कहिल्यै सिक्दैन',
    'A physician writes from the ward where the referral system actually ends.':
      'रेफरल प्रणाली साँच्चै अडिने वडाबाटै एक चिकित्सकले लेख्नुभएको छ।',

    /* about */
    'The publication': 'प्रकाशन', 'About us': 'हाम्रो बारेमा',
    'News247 is an opinion publication with a daily news beside it. We publish a small number of pieces, each written by a person whose name is printed, with one photograph.':
      'News247 दैनिक समाचारसहितको एक विचार प्रकाशन हो। हामी थोरै लेख प्रकाशित गर्छौं, हरेक लेख लेखकको नामसँग र एउटा फोटोसँग छापिन्छ।',
    'What we publish': 'हामीले के प्रकाशित गर्छौं',
    'Two kinds of thing. Articles, which are editorials, signed opinion columns, commentary and guest contributions; and news items, which the desk reports and which carry no opinion in the text. The label above every headline tells you which one you are reading, and the label is not a decoration: an editorial speaks for the publication, a signed column speaks for its writer, and a guest contribution speaks for neither of us.':
      'दुई प्रकारका लेख। एउटा लेख, अर्थात् सम्पादकीय, हस्ताक्षरित विचार, टिप्पणी र अतिथि लेख; अर्को डेस्कले रिपोर्ट गर्ने समाचार, जसको पाठमा कुनै विचार हुँदैन। हरेक शीर्षकमाथिको लेबलले कुन पढ्दैहुनुहुन्छ भन्छ, र त्यो सजावट होइन: सम्पादकीयले प्रकाशनको भनाइ राख्छ, हस्ताक्षरित लेखले लेखकको, र अतिथि लेखले हामीमध्ये कसैको पनि होइन।',
    'We publish in English and in Nepali. A piece runs in the language it was written in. The translate button exists so a reader is not stopped by language, not so the desk can avoid saying something clearly.':
      'हामी अंग्रेजी र नेपाली दुवैमा प्रकाशित गर्छौं। लेख जुन भाषामा लेखियो त्यही भाषामै छापिन्छ। अनुवाद बटन पाठकलाई भाषाले रोक्न नदिन हो, डेस्कलाई स्पष्ट लेख्नै नपरोस् भन्ने होइन।',
    'How the desk is arranged': 'डेस्क कसरी चल्छ',
    'One super admin holds the publication, the settings and the staff seats. An opinion editor runs the articles and chooses what is featured on the Opinion page. News editors run the daily news line, and there are several of them on purpose, so that a single absence cannot stop the publication. Editors may schedule a piece in advance; the schedule is kept in Nepal time and the site says so out loud.':
      'एउटा सुपर एडमिनले प्रकाशन, सेटिङ र स्टाफ सिट सम्हाल्छ। विचार सम्पादकले लेख चलाउँछ र विचार पृष्ठमा कुन अगाडि आउने भन्ने तोक्छ। समाचार सम्पादकहरू जानीजानी धेरै राखिएका छन्, ताकि एकजनाको अनुपस्थितिले प्रकाशन रोकिनेछैन। सम्पादकले लेख पहिले नै तालिकाबद्ध गर्न सक्छन्; समय नेपालको घडी अनुसार राखिन्छ र साइटले त्यही खुलेर भन्छ।',
    'Every published piece keeps its history. An editor who changes a headline can put the earlier one back, and the earlier text is never thrown away. Nothing on this site is deleted to solve a problem.':
      'प्रकाशित हरेक लेखको इतिहास रहन्छ। शीर्षक फेर्ने सम्पादकले पुरानो फेरि राख्न सक्छन्, र पुरानो पाठ कहिल्यै फालिँदैन। यो साइटमा कुनै समस्या समाधान गर्न लेख मेटाइँदैन।',
    'Editorial independence': 'सम्पादकीय स्वतन्त्रता',
    'The desk decides what runs. Owners, advertisers and sponsors do not see a piece before it is published and cannot pull it down afterwards. Where a subject involves the publication\'s own funding, we say so inside the piece.':
      'के छापिन्छ भन्ने डेस्कले तोक्छ। मालिक, विज्ञापनदाता र प्रायोजकले प्रकाशनअघि लेख देख्दैनन्, र पछि हटाउन पनि सक्दैनन्। कुनै विषय प्रकाशनको आफ्नै आम्दानीसँग जोडिएको भए त्यो कुरा लेखभित्रै लेखिन्छ।',
    'Money from an advertiser buys a place, never a voice. A paid article is marked':
      'विज्ञापनदाताको पैसाले ठाउँ किन्छ, विचार होइन। पैसा लिइएको लेख',
    'in its label row and in the letter, and a paid article is never filed under Editorial or Commentary. Advertising slots are switchable from the desk, and the same is true of the machine translation and the alerts.':
      'लेबल लाइनमा र इमेलमा पनि चिनिन्छ, र पैसा लिइएको लेख कहिल्यै सम्पादकीय वा टिप्पणीमा राखिँदैन। विज्ञापन स्लट डेस्कबाट खोल्न-बन्द गर्न मिल्छ, मेसिन अनुवाद र सूचना पनि उस्तै हुन्।',
    'If we get a fact wrong, we correct it at the foot of the piece, name what was wrong, and keep the date of the first publication visible. We do not quietly rewrite history.':
      'हामीले कुनै तथ्य गल्ती गरेमा लेखको तल सच्याउँछौं, के गलत थियो भन्छौं, र पहिलो प्रकाशनको मिति देखिँदै राख्छौं। इतिहास चुपचाप फेरि लेखिँदैन।',
    'Legal disclaimer': 'कानुनी अस्वीकरण',
    'Articles are the personal views of their writers and do not necessarily reflect the position of News247 or of NepTech Solutions. Nothing published here is legal, medical, investment or tax advice.':
      'लेखमा लेखकको निजी विचार हुन्छ; त्यो News247 वा NepTech Solutions को भन्नाई अनिवार्य होइन। यहाँ प्रकाशित कुनै पनि कुरा कानुनी, चिकित्सा, लगानी वा करको सल्लाह होइन।',
    'Photographs are either taken for the publication, supplied with written permission by the person or office named in the caption, or used under a licence that permits it. A credit is printed on the page. If a rightsholder believes an image or a text has been used wrongly, the contact page carries the address and a removal is made without waiting for a legal notice.':
      'फोटोहरू प्रकाशनकै लागि खिचिएका, क्याप्शनमा नाम लेखिएको व्यक्ति वा कार्यालयले लिखित अनुमति दिएका, वा अनुमति दिइएको इजाजतअन्तर्गत प्रयोग गरिएका हुन्छन्। पृष्ठमा क्रेडिट छापिन्छ। कुनै तस्बिर वा पाठ गलत प्रयोग भएको भन्ने अधिकारभोगताले सम्पर्क पृष्ठको ठेगानामा लेख्दा कानुनी पत्र पर्खनुपर्दैन, हटाइदिइन्छ।',
    'Translations shown through the translate button are produced by a machine at the reader\'s request. Where the translation and the original disagree, the original governs.':
      'अनुवाद बटनले देखाउने पाठ पाठकको अनुरोधमा मेसिनले गरेको हो। अनुवाद र मूल पाठ फरक पर्छन् भने मूल पाठ नै मान्य हुन्छ।',
    'External links are pointed at for context. We do not control them and we do not answer for what they say. Advertisements on this site are marked as such; a reader who clicks one is dealing with the advertiser, not with the publication.':
      'बाहिरी लिंक सन्दर्भका लागि राखिएका हुन्। तिनमाथि हाम्रो नियन्त्रण छैन र तिनले के भन्छन् भन्ने जवाफदेही हामी होइनौं। यो साइटका विज्ञापन चिन्हित हुन्छन्; क्लिक गर्ने पाठक विज्ञापनदातासँग सौदा गर्छ, प्रकाशनसँग होइन।',
    'This site keeps no reader account, asks no reader to log in, and does not comment on what readers say about each other, because there are no comments. What it stores in a browser is the list of pieces you saved.':
      'यो साइटमा पाठकको खाता हुँदैन, कसैलाई लगइन गर्न भनिँदैन, र पाठकले एकअर्काबारे के भन्छन् भन्ने कुरामा हामी बोल्दैनौं, किनभने टिप्पणी खोलिँदैन। ब्राउजरमा राखिने कुरा तपाईँले सुरक्षित गरेको लेखको सूची मात्र हो।',
    'Published by': 'प्रकाशक',
    ', Kathmandu, Nepal. Contact, corrections and complaints:':
      ', काठमाडौं, नेपाल। सम्पर्क, सच्याउने र उजुरीको ठेगाना:',
    'the contact page': 'सम्पर्क पृष्ठ',
    'Elsewhere': 'अन्यत्र',
    'Guest contributions, 700 to 1200 words': 'अतिथि लेख, ७०० देखि १२०० शब्द',
    'Advertise with us': 'हामीमा विज्ञापन दिनुहोस्',
    'Three slots per page, and sponsored articles': 'पृष्ठप्रति तीन स्लट, र प्रायोजित लेख',
    'Contact and corrections': 'सम्पर्क र सच्याइएका अंश',
    'One address, answered in working days': 'एउटा ठेगाना, कार्यदिनमा जवाफ',
    'By month and by day. Nothing deleted': 'महिना अनुसार, दिन अनुसार। कुनै लेख मेटाइँदैन',

    /* write for us */
    'Guest contributions': 'अतिथि लेख',
    'We pay nothing and we take a small number of pieces from writers outside the desk. What we ask for is a claim, evidence, and a reader who is not already convinced.':
      'हामी पारिश्रमिक दिँदैनौं, र डेस्कबाहिरका लेखकबाट थोरै लेख लिन्छौं। हामीले माग्ने कुरा: एउटा दाबी, त्यसको प्रमाण, र पहिले नै मानिसकेको नभएको पाठक।',
    'What fits': 'के मिल्छ',
    'Politics, economics, international affairs, and society. If the piece needs a paragraph of background before it can argue, it belongs on a news item instead, and the desk can publish that as news rather than opinion.':
      'राजनीति, अर्थतन्त्र, अन्तर्राष्ट्रिय विषय र समाज। बहस सुरु गर्न अघि पृष्ठभूमिको अनुच्छेद चाहिने हो भने त्यो लेख विचार होइन, समाचार हो; डेस्कले त्यसलाई समाचारका रूपमा छाप्न सक्छ।',
    '700 to 1200 words. Longer pieces run when the argument cannot be shorter, not when it is merely long.':
      '७०० देखि १२०० शब्द। बहस छोटो हुनै नसक्ने भए लामो लेख छापिन्छ, मात्र लामो भएर होइन।',
    'Your own analysis or your own reporting. We do not rewrite another outlet\'s work, and we will not publish a piece that does.':
      'आफ्नै विश्लेषण वा आफ्नै रिपोर्ट। अर्को माध्यमको काम हामी फेरि लेख्दैनौं, र त्यस्तो लेख छापिँदैन।',
    'One photograph if you hold the rights to it, with a credit line. Otherwise the desk chooses.':
      'अधिकार तपाईँको भए एउटा फोटो, क्रेडिटसहित। नभए फोटो डेस्कले तोक्छ।',
    'How the pitch goes': 'प्रस्ताव कसरी अघि बढ्छ',
    'Send the argument in two sentences, the evidence you intend to use, and who you are. If the desk wants it, you will hear back within five working days with a word count and a date. Nothing runs without your approval of the final text, and the label on your piece says':
      'बहस दुई वाक्यमा, प्रयोग गर्ने प्रमाण, र तपाईँ को हुनुहुन्छ भन्ने पठाउनुहोस्। डेस्कलाई मन परे पाँच कार्यदिनभित्र शब्दसंख्या र मितिसहित जवाफ आउँछ। अन्तिम पाठ तपाईँले मानेपछि मात्र छापिन्छ, र तपाईँको लेखमाथिको लेबलले',
    'so a reader knows whose view it is.': 'भन्छ, ताकि पाठकलाई कसको विचार हो थाहा हुन्छ।',
    'We publish in the language you write in. If you write in Nepali, it stays Nepali and the translate button carries it to readers who prefer English.':
      'जुन भाषामा लेख्नुहुन्छ त्यही भाषामै छापिन्छ। नेपालीमा लेख्नुभए नेपाली नै रहन्छ, र अनुवाद बटनले अंग्रेजी रोज्ने पाठकसम्म पुर्‍याउँछ।',
    'Send it': 'पठाउनुहोस्',
    'Your name': 'तपाईँको नाम', 'Email': 'इमेल',
    'Language of the piece': 'लेखको भाषा', 'English': 'अंग्रेजी', 'Subject': 'विषय',
    'International affairs': 'अन्तर्राष्ट्रिय विषय',
    'The argument, in two sentences': 'बहस, दुई वाक्यमा',
    'Draft link or attached text': 'मस्यौदाको लिंक वा टाँसिएको पाठ',
    'Send the pitch': 'प्रस्ताव पठाउनुहोस्',
    'Before you write': 'लेख्नुअघि',
    'Read two pieces on the': 'पहिले दुई लेख पढ्नुहोस्,',
    'Opinion page': 'विचार पृष्ठ',
    '. If you would not argue with either of them, this is probably the wrong shape for what you have.':
      ' यदि तपाईँ दुवैसँग बहस गर्न चाहनुहुन्न भने, तपाईँसँग भएको कुरा यो ढाँचामा पर्ने होइन।',
    'We will not': 'हामी गर्दैनौं',
    'Take a fee to publish': 'छाप्न पैसा लिने',
    'Sponsored pieces are marked, and never called opinion': 'प्रायोजित लेख चिन्हित हुन्छन्, विचार भनिँदैन',
    'Run a piece an advertiser reviewed': 'विज्ञापनदाताले हेरेको लेख छापने',
    'The desk reads it first and last': 'डेस्कले पहिले र अन्त्यसम्म पढ्छ',
    'Publish a rewrite': 'अन्यको लेख घुमाएर छाप्ने',
    'Original work only, and other people\'s work is labelled': 'आफ्नो काम मात्र, अरूको काम उल्लेख गरिन्छ',

    /* advertise */
    'Slots and sponsored pieces': 'स्लट र प्रायोजित लेख',
    'Three positions on a page, never more. You can send your own banner or your AdSense code, and the desk can close any slot on any section without touching a line of the site.':
      'एउटा पृष्ठमा तीन ठाउँ, भन्दा बढी कहिल्यै होइन। तपाईँको आफ्नै ब्यानर वा AdSense कोड दिन सक्नुहुन्छ, र डेस्कले साइटको कुनै लाइन छोएबिना कुनै विभागको कुनै स्लट बन्द गर्न सक्छ।',
    'Slot 1. Under the lead': 'स्लट १। मुख्य लेखमुनि',
    'A wide band on the home page and at the top of an article. Reads as part of the page rather than as a popup.':
      'गृहपृष्ठमा र लेखको सुरुमा चौडा पट्टी। पपअपजस्तो होइन, पृष्ठकै अंगजस्तो देखिन्छ।',
    '728 by 90 on desktop, 320 by 100 on phone.': 'डेस्कटपमा ७२८ गुणा ९०, फोनमा ३२० गुणा १००।',
    'Slot 2. Inside the piece': 'स्लट २। लेखभित्र',
    'One placement between paragraphs, after the argument has already begun. Never above the headline.':
      'अनुच्छेदबीचमा एउटा, बहस सुरु भइसकेपछि। शीर्षकमाथि कहिल्यै होइन।',
    'Responsive in-page unit.': 'पृष्ठअनुसार ढल्किने भित्री युनिट।',
    'Slot 3. The column': 'स्लट ३। दायाँ स्तम्भ',
    'The right column on desktop. On a phone it sits below the river, so nobody has to scroll past it to read.':
      'डेस्कटपमा दायाँ स्तम्भ। फोनमा यो ताजा धाराको तल बस्छ, पढ्न कसैलाई यसलाई पार गर्नुपर्दैन।',
    '300 by 250, and it does not follow you down the page.': '३०० गुणा २५०, र पृष्ठतल पछि दौडिँदैन।',
    'Sponsored article': 'प्रायोजित लेख',
    'A paid piece runs with the label': 'पैसा लिइएको लेख यो लेबलसँग छापिन्छ:',
    'in its row and in the letter, and is filed under News or a subject rather than under Editorial, Opinion or Commentary. It is written by the payer or by us, and the label stays whatever the deal is.':
      'लेबल लाइनमा र इमेलमा, र सम्पादकीय, विचार वा टिप्पणीमा होइन समाचार वा विषयमा राखिन्छ। लेख दाताले लेख्छ वा हामीले, तर लेबल सौदा जेसुकै भए रहन्छ।',
    'Formats we accept': 'हामीले लिने ढाँचा',
    'Static banner images, your own HTML for an ad served elsewhere, or an AdSense unit code pasted into the desk. Nothing that autoplays sound, nothing that covers the article, no popups, and no ad above the headline. One photograph stays with each piece, which is why an ad never pretends to be a photo.':
      'स्थिर ब्यानर तस्बिर, अर्को ठाउँबाट सर्भ हुने विज्ञापनको आफ्नै HTML, वा डेस्कमा टाँस्ने AdSense युनिट कोड। आवाज आफै बज्ने, लेख ढाक्ने, पपअप हुने वा शीर्षकमाथि आउने कुनै विज्ञापन लिइँदैन। हरेक लेखसँग एउटा फोटो रहने भएकाले विज्ञापन कहिल्यै फोटो बनेर बस्दैन।',
    'What we will not run': 'कुन विज्ञापन चल्दैन',
    'Currency schemes, miracle health claims, anything aimed at children, and political advertising presented as news. An advertiser cannot see an article before it is published and cannot have one removed after.':
      'मुद्रा योजना, चमत्कारिक स्वास्थ्य दाबी, बालबालिकालाई लक्षित कुनै पनि कुरा, र समाचारजस्तो देखाइएको राजनीतिक विज्ञापन। विज्ञापनदाताले प्रकाशनअघि लेख देख्न सक्दैन, र पछि हटाउन पनि सक्दैन।',
    'Booking': 'बुकिङ',
    'Organisation and contact name': 'संस्था र सम्पर्क नाम',
    'Which slot': 'कुन स्लट',
    'Slot 1, under the lead': 'स्लट १, मुख्य लेखमुनि',
    'Slot 2, inside the piece': 'स्लट २, लेखभित्र',
    'Slot 3, the column': 'स्लट ३, दायाँ स्तम्भ',
    'Run dates': 'चल्ने मिति',
    'What is being advertised': 'केको विज्ञापन हो',
    'Ask for dates': 'मिति सोध्नुहोस्',
    'Why the count stays at three': 'स्लट किन तीनमै रहन्छन्',
    'Google has no fixed cap on units per page any more; its rule is about placement and about ads that catch a click by accident. Three is our own limit, and the desk can close a slot on one section only.':
      'गुगलले अब पृष्ठप्रति युनिटको निश्चित सीमा तोक्दैन; त्यसको नियम कहाँ बस्ने भन्ने र गल्तीले क्लिक खोस्ने विज्ञापनबारे हो। तीन हाम्रो आफ्नै सीमा हो, र डेस्कले एउटा विभागको मात्र स्लट बन्द गर्न सक्छ।',
    'Until AdSense arrives': 'AdSense आउन्जेल',
    'A new site is usually approved after it has real content and some age on its own domain. Slots run your own banners in the meantime, so an empty box never shows on the page.':
      'नयाँ साइट प्रायः वास्तविक सामग्री र आफ्नै डोमेनमा केही पुरानो भएपछि स्वीकृत हुन्छ। त्यसअघि स्लटमा तपाईँकै ब्यानर चल्छ, पृष्ठमा खाली बाकस कहिल्यै देखिँदैन।',
    'This is slot 3. Same box, your banner.': 'यो स्लट ३ हो। उही बाकस, तपाईँको ब्यानर।',

    /* contact */
    'One door, three addresses': 'एउटा ढोका, तीन ठेगाना',
    'Contact': 'सम्पर्क',
    'There is no comment section on this site, so this is where a reader answers back. Mail is read by the desk, and a correction is printed on the article itself.':
      'यो साइटमा टिप्पणी खोलिँदैन, त्यसैले पाठकले जवाफ दिन यही आउँछ। इमेल डेस्कले पढ्छ, र सच्याइएको अंश लेखमै छापिन्छ।',
    'Corrections': 'सच्याइएका अंश',
    'Named, dated, and placed at the foot of the piece. We do not silently rewrite what we published.':
      'नाम र मितिसहित लेखको तल राखिन्छ। हामीले छापेको कुरा चुपचाप फेरि लेखिँदैन।',
    'Rightsholders': 'अधिकारभोगता',
    'An image or text used wrongly. Send the link and what you own. Removal does not wait for a legal notice.':
      'तस्बिर वा पाठ गलत प्रयोग भएको भए लिंक र आफ्नो अधिकार पठाउनुहोस्। हटाउन कानुनी पत्र पर्खिँदैन।',
    'Complaints': 'उजुरी',
    'Anything about the desk, a writer, or an advert that broke our own rules.':
      'डेस्क, लेखक वा हाम्रै नियम तोड्ने विज्ञापनबारे कुनै पनि कुरा।',
    'Not answered here': 'यहाँ जवाफ आउँदैन',
    'Subscribers, saved pieces and alerts: the article letter carries an unsubscribe line in every issue, and a saved list is only on your own device so we cannot clear it for you.':
      'सदस्यता, सुरक्षित लेख र सूचना: इमेल पत्रिकामा हरेक अंकमा अनसब्सक्राइभ लाइन हुन्छ, र सुरक्षित सूची तपाईँको यन्त्रमा मात्र बस्छ, त्यसैले हामी त्यो खाली गर्न सक्दैनौं।',
    'Write to the desk': 'डेस्कलाई लेख्नुहोस्',
    'Email for the reply': 'जवाफ पठाउने इमेल',
    'What this is about': 'विषय',
    'A correction': 'सच्याउनुपर्ने कुरा',
    'An image or text right': 'तस्बिर वा पाठको अधिकार',
    'A complaint about an advert': 'विज्ञापनबारे उजुरी',
    'Feedback to a writer': 'लेखकलाई प्रतिक्रिया',
    'Something else': 'अन्य कुरा',
    'Link to the piece, if there is one': 'लेखको लिंक, भए पठाउनुहोस्',
    'Your message': 'तपाईँको सन्देश',
    'Send to the desk': 'डेस्कलाई पठाउनुहोस्',
    'Published by NepTech Solutions, Kathmandu. Working days are Sunday to Friday. Mail sent to a writer\'s own address, where a piece prints one, does not reach the desk.':
      'NepTech Solutions, काठमाडौंबाट प्रकाशित। कार्यदिन आइतबार देखि शुक्रबार। लेखमा छापिएको लेखकको निजी ठेगानामा पठाएको इमेल डेस्कमा आउँदैन।',
    'Why no comments': 'टिप्पणी किन छैन',
    'A comment board on a political site is a moderation job, and the liability for what strangers say is not worth the traffic. Write to us instead, and if a letter is worth publishing it runs as a guest contribution under its own label.':
      'राजनीतिक साइटको टिप्पणी सञ्चालन गर्न पूरै मध्यस्थता चाहिन्छ, र अपरिचित मानिसले भनेको लागि लिनुपर्ने जिम्मेवारी भीडबाट मिल्ने भन्दा ठूलो हो। हामीलाई लेख्नुहोस्; पत्र छाप्न लायक भए आफ्नै लेबलसहित अतिथि लेखका रूपमा आउँछ।',
    'Pitches to the opinion desk': 'विचार डेस्कका प्रस्ताव',
    'Slots, banners, sponsored pieces': 'स्लट, ब्यानर, प्रायोजित लेख',
    'About and legal': 'हाम्रो बारेमा र कानुनी',
    'Independence, disclaimer, who runs the desk': 'स्वतन्त्रता, अस्वीकरण, डेस्क चलाउने को'
  };

  Object.keys(NE_FILE).forEach(function (k) { NE[k] = NE_FILE[k]; });

  function tr(s) { return NE[s] || s; }
  function ui(s) { return LANG === 'ne' ? tr(s) : s; }

  /* The English the author filed, or the Nepali the reader asked for. A piece with no
     translation falls back to the original instead of rendering an empty card. */
  function txt(item) {
    var alt = LANG === 'ne' && item.ne ? item.ne : null;
    return {
      title: (alt && alt.title) || item.title,
      dek: (alt && alt.dek) || item.dek
    };
  }

  function setLang(lang) {
    if (lang === LANG) return;
    LANG = lang;
    try { localStorage.setItem('news247.lang', lang); } catch (e) {}
    applyLang();
  }

  function setTheme(mode) {
    THEME = mode;
    try { localStorage.setItem('news247.theme', mode); } catch (e) {}
    document.documentElement.setAttribute('data-theme', mode);
    paintTools();
  }

  /* The static pages carry hundreds of filed sentences. Tagging every one of them by hand in
     the markup is the same dictionary written twice, so the desk keeps one table and matches a
     text node against it by its exact wording. Advertisers' copy, and any paragraph the author
     filed as a language pair, is left alone. */
  var FILED = new WeakMap();

  function filePass() {
    var root = document.querySelector('main');
    if (!root || currentPage() === 'admin.html') return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    var hosts = [];
    var node;
    while ((node = walker.nextNode())) {
      var host = node.parentElement;
      if (!host || host.closest('[data-ne], [data-lang], .creative, script, style')) continue;
      var key = node.textContent.replace(/\s+/g, ' ').trim();
      var word = Object.prototype.hasOwnProperty.call(NE, key) ? NE[key] : null;
      var fig = LANG === 'ne' ? neFig(key) : null;
      if (!word && !fig && !FILED.has(node)) continue;
      if (!FILED.has(node)) FILED.set(node, node.textContent);
      if (LANG !== 'ne') { node.textContent = FILED.get(node); continue; }
      /* The gap a node arrived with is what keeps two swapped neighbours from running together,
         so the spacing is measured once and put back around the Nepali text. */
      var gaps = /^\s*/.exec(FILED.get(node))[0];
      var tail = /\s*$/.exec(FILED.get(node))[0];
      node.textContent = gaps + (word || fig) + tail;
      if (hosts.indexOf(host) === -1) hosts.push(host);
    }
    Array.prototype.forEach.call(hosts, function (el) { el.setAttribute('lang', LANG); });
  }

  function applyLang() {
    document.documentElement.classList.toggle('lang-ne', LANG === 'ne');

    Array.prototype.forEach.call(document.querySelectorAll('[data-ne]'), function (el) {
      /* The first pass remembers the filed text, so switching back is lossless even for
         nodes the page never wrote a data-en for. */
      if (!el.hasAttribute('data-en')) el.setAttribute('data-en', el.textContent);
      el.textContent = LANG === 'ne' ? el.getAttribute('data-ne') : el.getAttribute('data-en');
      el.setAttribute('lang', LANG);
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-ne-ph]'), function (el) {
      if (!el.hasAttribute('data-en-ph')) el.setAttribute('data-en-ph', el.getAttribute('placeholder') || '');
      el.setAttribute('placeholder', LANG === 'ne' ? el.getAttribute('data-ne-ph') : el.getAttribute('data-en-ph'));
    });
    filePass();

    Array.prototype.forEach.call(document.querySelectorAll('[data-pair] [data-lang]'), function (el) {
      el.hidden = el.getAttribute('data-lang') !== LANG;
    });
    var note = document.querySelector('[data-tnote]');
    if (note) note.hidden = LANG === 'en';
    var tag = document.querySelector('[data-langtag]');
    if (tag) tag.textContent = ui(LANG === 'en' ? 'Original language' : 'Machine translation');

    LANG_HOOKS.forEach(function (fn) { fn(LANG); });
    paintTools();
  }

  /* ---------------------------------------------------------------- chrome */

  var LINKS = [
    ['index.html', 'Home'],
    ['latest.html', 'Latest'],
    ['opinions.html', 'Opinion'],
    ['archive.html', 'Archive'],
    ['saved.html', 'Saved'],
    ['about.html', 'About']
  ];

  /* Kept off the tab row on purpose: these are desk doors, not sections a reader browses. */
  var EXTRA = [
    ['write.html', 'Write for us'],
    ['advertise.html', 'Advertise']
  ];

  function currentPage() {
    var p = location.pathname.split('/').pop();
    return (p === '' || p === null) ? 'index.html' : p;
  }

  function buildNav() {
    var host = document.getElementById('nav');
    if (!host) return;
    var cur = currentPage();

    function navLinks() {
      var main = LINKS.map(function (l) {
        var on = l[0] === cur ? ' class="is-on" aria-current="page"' : '';
        return '<a href="' + l[0] + '"' + on + '>' + ui(l[1]) + '</a>';
      }).join('');
      var side = EXTRA.map(function (l) {
        return '<a href="' + l[0] + '">' + ui(l[1]) + '</a>';
      }).join('');
      return main + side;
    }

    host.className = 'masthead';
    host.innerHTML =
      '<div class="wrap masthead-in">' +
        '<a class="mark" href="index.html">News<em>247</em></a>' +
        '<form class="quicksearch" action="search.html" method="get" role="search">' +
          '<input type="search" name="q" placeholder="Search articles, authors, subjects" aria-label="Search" data-ne-ph="लेख, लेखक र विषय खोज्नुहोस्">' +
          '<button type="submit" class="btn btn--sm">' + ui('Go') + '</button>' +
        '</form>' +
        '<div class="bar-tools">' +
          '<div class="lang-seg" role="group" aria-label="Language">' +
            '<button type="button" data-lang-set="en">ENG</button>' +
            '<button type="button" data-lang-set="ne" lang="ne">नेपाली</button>' +
          '</div>' +
          '<button class="theme-btn" id="themeBtn" type="button"><i></i><span>Dark</span></button>' +
        '</div>' +
        '<button class="menu-btn" id="menuBtn" aria-expanded="false" aria-controls="links">Menu</button>' +
      '</div>' +
      '<nav class="links" id="links">' + navLinks() + '</nav>';

    var btn = document.getElementById('menuBtn');
    var sheet = document.getElementById('links');
    btn.addEventListener('click', function () {
      var open = sheet.classList.toggle('is-open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    /* The desk reads these on every language change so the sheet keeps its order. */
    onLang(function () {
      sheet.innerHTML = navLinks();
      btn.textContent = ui('Menu');
      var go = host.querySelector('.quicksearch .btn');
      if (go) go.textContent = ui('Go');
    });

    Array.prototype.forEach.call(host.querySelectorAll('[data-lang-set]'), function (b) {
      b.addEventListener('click', function () {
        if (b.getAttribute('data-lang-set') === LANG) return;
        setLang(LANG === 'en' ? 'ne' : 'en');
        toast(LANG === 'ne'
          ? 'साइट नेपालीमा ल्याइयो। अनुवाद मेसिनले गरेको हो; लेख जुन भाषामा लेखियो त्यही मान्य रहन्छ।'
          : 'The site is back in English. Machine translation, and the filed text still stands.');
      });
    });

    document.getElementById('themeBtn').addEventListener('click', function () {
      setTheme(THEME === 'dark' ? 'light' : 'dark');
    });

    paintTools();
  }

  /* Which half of the bar is switched on right now. */
  function paintTools() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-lang-set]'), function (b) {
      var on = b.getAttribute('data-lang-set') === LANG;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    var t = document.getElementById('themeBtn');
    if (!t) return;
    var dark = THEME === 'dark';
    t.setAttribute('aria-pressed', dark ? 'true' : 'false');
    t.querySelector('span').textContent = ui(dark ? 'Light' : 'Dark');
    t.setAttribute('title', ui(dark ? 'Switch to the light page' : 'Switch to the dark page'));
  }

  var FOOT = [
    ['News247', [['about.html', 'About us'], ['about.html#independence', 'Editorial independence'],
      ['about.html#disclaimer', 'Legal disclaimer'], ['contact.html', 'Contact']]],
    ['Sections', [['latest.html', 'Latest news'], ['opinions.html', 'Opinion'],
      ['archive.html', 'Archive'], ['saved.html', 'Saved articles']]],
    ['Contribute', [['write.html', 'Write for us'], ['advertise.html', 'Advertise with us']]]
  ];

  function buildFooter() {
    var host = document.getElementById('foot');
    if (!host) return;
    host.className = 'footer';

    function paint() {
      var cols = FOOT.map(function (col) {
        return '<div><h5>' + ui(col[0]) + '</h5><ul>' + col[1].map(function (l) {
          return '<li><a href="' + l[0] + '">' + ui(l[1]) + '</a></li>';
        }).join('') + '</ul></div>';
      }).join('');
      host.innerHTML =
        '<div class="wrap footer-in">' +
          '<div class="footer-cols">' + cols + '</div>' +
          '<form class="news-signup" id="newsSignup">' +
            '<h5>' + ui('The article letter') + '</h5>' +
            '<p>' + ui('Every opinion piece we publish, once in your inbox. Free, and you can leave at any time.') + '</p>' +
            '<div class="signup-row">' +
              '<input class="input" type="email" required placeholder="you@example.com" aria-label="Email address">' +
              '<button class="btn btn--accent" type="submit">' + ui('Subscribe') + '</button>' +
            '</div>' +
          '</form>' +
          '<p class="fine">' + ui('News247 is an independent opinion publication with a daily news desk. Machine translation is offered for reader convenience; the language in which a piece was written is the one that stands.') + '</p>' +
        '</div>';

      var f = document.getElementById('newsSignup');
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        f.reset();
        toast(ui('Check your inbox. Confirm once and the letter is yours.'));
      });
    }

    paint();
    onLang(paint);
  }

  /* ---------------------------------------------------------------- bits */

  function kicker(item) {
    var cls = item.type === 'news' ? 'kicker kicker--news' : 'kicker';
    return '<span class="' + cls + '">' + ui(item.label) + '</span>';
  }

  function meta(item) {
    var bits = [];
    if (item.author) bits.push(item.author);
    bits.push(neDate(item.when));
    if (item.mins) bits.push(neNum(item.mins) + ' ' + ui('min'));
    return '<span class="meta">' + bits.join(' <span class="dot">.</span> ') + '</span>';
  }

  /* Nepali needs its own font stack, and a heading written in Devanagari has to be marked
     as such or the serif face drops the vowels below the baseline. */
  function nl(s) {
    return LANG === 'ne' ? ' lang="ne"' : '';
  }

  function card(item) {
    var s = txt(item);
    var views = item.type === 'article' ? '<span class="views">' + fmtViews(item.views) + ' ' + ui('reads') + '</span>' : '';
    var sponsor = item.sponsored ? '<span class="chip chip--sponsored">' + ui('Sponsored') + '</span>' : '';
    var tag = item.tags && item.tags.length ? '<span class="chip chip--' + item.tags[0] + '">' + ui(item.tags[0]) + '</span>' : '';
    var pic = item.img ? '<img src="assets/img/' + item.img + '.jpg" alt="" loading="lazy" onerror="this.remove()">' : '';
    return '<article class="card card--' + item.type + '">' +
      '<a class="shot shot--' + item.type + '" href="' + item.href + '" aria-label="' + s.title + '">' + pic + '<span>' + ui(item.cat) + '</span></a>' +
      '<div class="card-body">' +
        '<p class="kicker-row">' + kicker(item) + '<span class="cat">' + ui(item.cat) + '</span>' + tag + sponsor + '</p>' +
        '<h3' + nl() + '><a href="' + item.href + '">' + s.title + '</a></h3>' +
        '<p class="dek"' + nl() + '>' + s.dek + '</p>' +
        '<p class="foot-row">' + meta(item) + views + '</p>' +
      '</div>' +
    '</article>';
  }

  function plainCard(item) {
    var s = txt(item);
    return '<li><a href="' + item.href + '"' + nl() + '>' + s.title + '</a><span>' + ui(item.cat) + ' <span class="dot">.</span> ' + neDate(item.when) + '</span></li>';
  }

  /* ---------------------------------------------------------------- saved */

  function savedIds() {
    try { return JSON.parse(localStorage.getItem('news247.saved') || '[]'); } catch (e) { return []; }
  }

  function isSaved(title) { return savedIds().indexOf(title) !== -1; }

  function toggleSave(title) {
    var list = savedIds();
    var at = list.indexOf(title);
    if (at === -1) { list.push(title); } else { list.splice(at, 1); }
    localStorage.setItem('news247.saved', JSON.stringify(list));
    return at === -1;
  }

  /* ---------------------------------------------------------------- river */

  function seedOf(title, salt) {
    var h = salt;
    for (var i = 0; i < title.length; i++) { h = (h * 31 + title.charCodeAt(i)) & 0xffffff; }
    return h;
  }

  function initRiver() {
    var river = document.getElementById('river');
    if (!river) return;

    var poolName = river.getAttribute('data-pool') || 'all';
    var pool = poolName === 'articles' ? ARTICLES : poolName === 'news' ? NEWS : ARTICLES.concat(NEWS);
    var active = 'all';
    var shown = [];
    var adAt = -1;
    var exhausted = false;
    var limit = 24;
    var loading = false;

    function match(it) {
      if (active === 'all') return true;
      if (active === 'article' || active === 'news') return it.type === active;
      if (active === 'breaking' || active === 'new' || active === 'latest') return it.tags.indexOf(active) !== -1;
      return it.cat === active;
    }

    function pass() {
      var salt = Math.floor(shown.length / pool.length) + 1;
      return pool
        .map(function (it) { return { it: it, h: seedOf(it.title, salt) }; })
        .sort(function (a, b) { return b.h - a.h; })
        .map(function (p) { return p.it; })
        .filter(match)
        .slice(0, 4);
    }

    /* One native unit after the first pass, which is where a real demand tag drops it. */
    function paint() {
      var html = shown.map(card).join('');
      if (adAt > -1 && shown.length >= adAt) {
        html = shown.slice(0, adAt).map(card).join('') + nativeAd() + shown.slice(adAt).map(card).join('');
      }
      river.innerHTML = html;
    }

    function fill() {
      if (exhausted || shown.length >= limit) return false;
      var picks = pass();
      if (!picks.length) { exhausted = true; return false; }
      if (!shown.length) adAt = 4;
      picks.forEach(function (it) { shown.push(it); });
      paint();
      return !exhausted && shown.length < limit;
    }

    var chips = document.getElementById('tags');
    if (chips) {
      Array.prototype.forEach.call(chips.querySelectorAll('[data-tag]'), function (c) {
        var b = c.querySelector('b');
        /* A reader chooses a filter by what it holds, so the count is real rather than
           left out of the mock. */
        if (b) {
          var want = c.getAttribute('data-tag');
          var was = active;
          active = want;
          b.textContent = pool.filter(match).length;
          active = was;
        }
      });
      chips.addEventListener('click', function (e) {
        var chip = e.target.closest('[data-tag]');
        if (!chip) return;
        active = chip.getAttribute('data-tag');
        Array.prototype.forEach.call(chips.querySelectorAll('[data-tag]'), function (c) {
          c.classList.toggle('is-on', c === chip);
        });
        shown = [];
        adAt = -1;
        exhausted = false;
        fill();
      });
    }

    fill();

    onLang(paint);

    var watch = document.getElementById('skeleton');
    var end = document.getElementById('riverEnd');
    var more = document.getElementById('riverMore');
    var sentinel = document.getElementById('sentinel');

    var auto = 'IntersectionObserver' in window;

    /* The river grows below a set of labels the page wrote, so those follow it and the
       language instead of being painted once. */
    function chrome(again) {
      if (watch) watch.setAttribute('aria-label', ui('Loading more'));
      if (end) end.hidden = again;
      /* With an observer the feed loads itself and the button would be a dead control;
         without one it is the only door. */
      if (more) {
        more.hidden = auto ? true : !again;
      }
    }

    function near() {
      var edge = sentinel || river;
      return edge && edge.getBoundingClientRect().top < window.innerHeight + 400;
    }

    function loadMore() {
      if (loading) return;
      loading = true;
      if (watch) watch.hidden = false;
      setTimeout(function () {
        var again = fill();
        if (watch) watch.hidden = true;
        loading = false;
        chrome(again);
        if (again && near()) loadMore();
      }, 420);
    }

    if (auto) {
      var io = new IntersectionObserver(function (rows) {
        if (rows[0].isIntersecting) loadMore();
      }, { rootMargin: '400px 0px' });
      io.observe(sentinel || river);
    }
    if (more) {
      more.addEventListener('click', function () { more.hidden = true; loadMore(); });
    }
    chrome(shown.length < limit);
    onLang(function () { chrome(!exhausted && shown.length < limit); });

    /* An instant jump (a fling, an anchor, a restored scroll position) leaves the
       sentinel outside the view both before and after, so the observer sees no
       change of state and never fires. Distance is checked on scroll too. */
    var tick = false;
    window.addEventListener('scroll', function () {
      if (tick || exhausted || shown.length >= limit || loading) return;
      tick = true;
      requestAnimationFrame(function () {
        tick = false;
        if (near()) loadMore();
      });
    }, { passive: true });

    var opinion = document.getElementById('opinionList');
    var archive = document.getElementById('archiveList');
    function sideLists() {
      if (opinion) opinion.innerHTML = ARTICLES.slice(0, 4).map(plainCard).join('');
      if (archive) archive.innerHTML = ARCHIVE.map(plainCard).join('');
    }
    sideLists();
    onLang(sideLists);
  }

  /* ---------------------------------------------------------------- save btn */

  function initSave() {
    var btns = document.querySelectorAll('[data-save]');
    if (!btns.length) return;
    Array.prototype.forEach.call(btns, function (btn) {
      var title = btn.getAttribute('data-save');
      function paint() {
        var on = isSaved(title);
        btn.textContent = ui(on ? 'Saved on this device' : 'Save for later');
        btn.classList.toggle('is-on', on);
      }
      paint();
      onLang(paint);
      btn.addEventListener('click', function () {
        /* The list is written here, not in paint: paint runs on every language change and
           must never spend a save. */
        var on = toggleSave(title);
        toast(ui(on ? 'Saved on this device. No account needed.' : 'Removed from your saved list.'));
        paint();
      });
    });
  }

  /* ---------------------------------------------------------------- translate */

  /* The in-article button used to own a language of its own. Now that the bar carries one
     switch for the whole site, it only asks the same state for the other half of the pair. */
  function initTranslate() {
    var btn = document.querySelector('[data-translate]');
    if (!btn) return;
    var base = btn.getAttribute('data-translate');
    var alt = base === 'en' ? 'ne' : 'en';

    function paint() {
      /* The button always names what the next press gives you, in the language you are
         reading right now. */
      btn.textContent = LANG === base
        ? ui(alt === 'ne' ? 'Read in Nepali' : 'Read in English')
        : ui('Show the original');
      btn.setAttribute('data-state', LANG === base ? 'base' : 'alt');
    }

    btn.addEventListener('click', function () {
      setLang(LANG === base ? alt : base);
    });
    paint();
    onLang(paint);
  }

  /* ---------------------------------------------------------------- share */

  function initShare() {
    Array.prototype.forEach.call(document.querySelectorAll('[data-share]'), function (btn) {
      btn.addEventListener('click', function () {
        var net = btn.getAttribute('data-share');
        var url = location.href;
        var text = document.title;
        if (net === 'copy') {
          if (navigator.clipboard) { navigator.clipboard.writeText(url); toast(ui('Link copied.')); }
          else { toast(url); }
          return;
        }
        if (net === 'native') {
          if (navigator.share) { navigator.share({ title: text, url: url }).catch(function () {}); }
          else { toast(ui('Your browser has no share sheet. Copy the link instead.')); }
          return;
        }
        var target = net === 'x'
          ? 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(text) + '&url=' + encodeURIComponent(url)
          : net === 'fb'
            ? 'https://www.facebook.com/sharer/sharer.php?u=' + encodeURIComponent(url)
            : 'https://wa.me/?text=' + encodeURIComponent(text + ' ' + url);
        window.open(target, '_blank', 'noopener');
      });
    });
  }

  /* ---------------------------------------------------------------- alerts */

  function initAlerts() {
    var btn = document.getElementById('alertBtn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      if (!('Notification' in window)) {
        toast(ui('This browser cannot receive site alerts. On an iPhone, add News247 to the Home Screen first.'));
        return;
      }
      Notification.requestPermission().then(function (state) {
        toast(state === 'granted'
          ? ui('Alerts are on. Breaking pieces and the day\'s opinion will reach this device.')
          : ui('You said no. You can turn alerts on again from your browser settings.'));
      }).catch(function () {
        toast(ui('The browser refused the request.'));
      });
    });
  }

  /* ---------------------------------------------------------------- search */

  function initSearch() {
    var box = document.getElementById('searchBox');
    if (!box) return;
    var out = document.getElementById('results');
    var count = document.getElementById('resultCount');
    var authorSel = document.getElementById('authorSel');
    var catSel = document.getElementById('catSel');
    var kindSel = document.getElementById('kindSel');
    var params = new URLSearchParams(location.search);

    if (authorSel) {
      var names = [];
      ARTICLES.concat(NEWS).forEach(function (it) {
        if (it.author && names.indexOf(it.author) === -1) names.push(it.author);
      });
      authorSel.innerHTML = '<option value="">' + ui('Any author') + '</option>' + names.map(function (n) {
        return '<option value="' + n + '">' + n + '</option>';
      }).join('');
    }
    if (catSel) {
      catSel.innerHTML = '<option value="">' + ui('Any subject') + '</option>' + CATS.map(function (c) {
        return '<option value="' + c + '">' + ui(c) + '</option>';
      }).join('');
    }

    box.value = params.get('q') || '';

    function run() {
      var q = box.value.trim().toLowerCase();
      var author = authorSel ? authorSel.value : '';
      var cat = catSel ? catSel.value : '';
      var kind = kindSel ? kindSel.value : '';
      var hits = ARTICLES.concat(NEWS).filter(function (it) {
        if (author && it.author !== author) return false;
        if (cat && it.cat !== cat) return false;
        if (kind && it.type !== kind) return false;
        if (!q) return true;
        var alt = it.ne || {};
        var hay = (it.title + ' ' + it.dek + ' ' + (alt.title || '') + ' ' + (alt.dek || '') + ' ' +
          (it.author || '') + ' ' + it.cat + ' ' + it.label).toLowerCase();
        return hay.indexOf(q) !== -1;
      });
      out.innerHTML = hits.length ? hits.map(card).join('')
        : '<p class="empty">' + ui('Nothing under that word yet. Try an author, a subject, or a shorter phrase.') + '</p>';
      count.textContent = neNum(hits.length) + ' ' + ui(hits.length === 1 ? 'result' : 'results');
    }

    box.addEventListener('input', run);
    [authorSel, catSel, kindSel].forEach(function (sel) {
      if (sel) sel.addEventListener('change', run);
    });
    /* A language flip rewrites the option labels, and the picked value survives because it
       is carried on the value attribute rather than read off the text. */
    onLang(function () {
      if (authorSel) {
        var keep = authorSel.value;
        Array.prototype.forEach.call(authorSel.options, function (o) {
          o.textContent = o.value ? o.value : ui('Any author');
        });
        authorSel.value = keep;
      }
      if (catSel) {
        var was = catSel.value;
        Array.prototype.forEach.call(catSel.options, function (o) {
          o.textContent = o.value ? ui(o.value) : ui('Any subject');
        });
        catSel.value = was;
      }
      run();
    });
    run();
  }

  /* ---------------------------------------------------------------- saved page */

  function initSavedPage() {
    var host = document.getElementById('savedList');
    if (!host) return;
    var ids = savedIds();
    var all = ARTICLES.concat(NEWS);
    var rows = all.filter(function (it) { return ids.indexOf(it.title) !== -1; });
    function paint() {
      host.innerHTML = rows.length ? rows.map(card).join('')
        : '<p class="empty">' + ui('Nothing saved yet. Open any article and press') +
          ' <em>' + ui('Save for later') + '</em>. ' +
          ui('The list lives on this device only, so no account and no email is asked for.') + '</p>';
    }
    paint();
    onLang(paint);
  }

  /* ---------------------------------------------------------------- admin */

  var PERMS = {
    owner: ['new', 'scheduled', 'history', 'editors', 'ads', 'alerts'],
    opinion: ['new', 'scheduled', 'history', 'alerts'],
    news: ['new', 'scheduled', 'history']
  };

  function applyRole(role) {
    var allowed = PERMS[role] || [];
    Array.prototype.forEach.call(document.querySelectorAll('[data-tab]'), function (b) {
      var ok = allowed.indexOf(b.getAttribute('data-tab')) !== -1;
      b.disabled = !ok;
      b.title = ok ? '' : 'Your role cannot open this desk.';
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-requires]'), function (el) {
      el.classList.toggle('is-locked', allowed.indexOf(el.getAttribute('data-requires')) === -1);
    });
    var types = document.querySelectorAll('[data-kind]');
    Array.prototype.forEach.call(types, function (r) {
      var want = r.getAttribute('data-kind');
      var ok = role === 'owner' || (role === 'opinion' && want === 'article') || (role === 'news' && want === 'news');
      r.disabled = !ok;
      var lab = r.closest('label');
      if (lab) lab.classList.toggle('is-locked', !ok);
    });
    var note = document.getElementById('roleNote');
    if (note) {
      note.textContent = role === 'owner' ? 'Super admin: every desk, and the only role that can create editor seats.'
        : role === 'opinion' ? 'Opinion editor: publishes articles and features them on the Opinion page. News is not this seat.'
        : 'News editor: publishes news items and schedules them. Articles are not this seat.';
    }
    var current = document.querySelector('.tabs button.is-on');
    if (role !== 'owner' && (!current || PERMS[role].indexOf(current.getAttribute('data-tab')) === -1)) {
      var first = document.querySelector('[data-tab="' + PERMS[role][0] + '"]');
      if (first) first.click();
    }
  }

  function initAdmin() {
    var tabs = document.querySelector('.tabs');
    if (!tabs) return;

    function open(name) {
      Array.prototype.forEach.call(tabs.querySelectorAll('[data-tab]'), function (b) {
        b.classList.toggle('is-on', b.getAttribute('data-tab') === name);
      });
      Array.prototype.forEach.call(document.querySelectorAll('.tabpane'), function (p) {
        p.hidden = p.id !== 'pane-' + name;
      });
    }

    tabs.addEventListener('click', function (e) {
      var b = e.target.closest('[data-tab]');
      if (!b || b.disabled) return;
      open(b.getAttribute('data-tab'));
    });

    var roleSel = document.getElementById('roleSel');
    roleSel.addEventListener('change', function () { applyRole(roleSel.value); });
    applyRole(roleSel.value);
    open(PERMS[roleSel.value][0]);

    /* composer + live preview */
    var t = document.getElementById('cTitle');
    var d = document.getElementById('cDek');
    var b = document.getElementById('cBody');
    var pv = document.getElementById('preview');

    function paint() {
      if (!pv) return;
      pv.querySelector('.pv-title').textContent = t.value || 'Headline goes here';
      pv.querySelector('.pv-dek').textContent = d.value || 'The one line that makes a reader stay.';
      pv.querySelector('.pv-body').textContent = b.value || 'First paragraph.';
    }
    [t, d, b].forEach(function (el) { if (el) el.addEventListener('input', paint); });
    paint();

    Array.prototype.forEach.call(document.querySelectorAll('[data-font]'), function (sel) {
      sel.addEventListener('change', function () {
        pv.style.setProperty('--' + sel.getAttribute('data-font'), sel.value);
      });
    });

    var photo = document.getElementById('cPhoto');
    if (photo) {
      photo.addEventListener('change', function () {
        var name = photo.files && photo.files[0] ? photo.files[0].name : '';
        document.getElementById('photoName').textContent = name || 'No picture chosen';
      });
    }

    var draftBtn = document.getElementById('saveDraft');
    if (draftBtn) {
      draftBtn.addEventListener('click', function () { toast('Draft saved. Nothing is live until you or an editor publishes it.'); });
    }
    var publish = document.getElementById('publishBtn');
    if (publish) {
      publish.addEventListener('click', function () {
        var when = document.querySelector('[name=publish]:checked').value;
        toast(when === 'now' ? 'Published. It is on the Latest river now.' : 'Scheduled. It publishes on the Nepal time you set.');
      });
    }

    /* version history + undo */
    Array.prototype.forEach.call(document.querySelectorAll('[data-restore]'), function (btn) {
      btn.addEventListener('click', function () {
        var v = btn.getAttribute('data-restore');
        toast('Version ' + v + ' restored as the live text. The old version stays in history.');
        Array.prototype.forEach.call(document.querySelectorAll('[data-restore]'), function (o) {
          o.disabled = o === btn;
        });
      });
    });

    /* seats */
    var seats = document.getElementById('seatBody');
    var seatCount = document.getElementById('seatCount');
    function paintSeats() {
      seatCount.textContent = seats.querySelectorAll('tr').length + ' seats on this publication';
    }
    document.getElementById('addSeat').addEventListener('click', function () {
      var name = document.getElementById('seatName').value.trim();
      var role = document.getElementById('seatRole').value;
      if (!name) { toast('Give the seat a name first.'); return; }
      seats.insertAdjacentHTML('beforeend',
        '<tr><td>' + name + '</td><td>' + role + '</td><td><span class="chip chip--on">Active</span></td>' +
        '<td class="ta-r"><button class="btn btn--sm" type="button" data-strip>Remove</button></td></tr>');
      document.getElementById('seatName').value = '';
      paintSeats();
      toast(name + ' can sign in as ' + role + ' now.');
    });
    seats.addEventListener('click', function (e) {
      if (!e.target.closest('[data-strip]')) return;
      e.target.closest('tr').remove();
      paintSeats();
    });
    paintSeats();

    /* ad slots */
    Array.prototype.forEach.call(document.querySelectorAll('[data-slot]'), function (sel) {
      sel.addEventListener('change', function () {
        var row = sel.closest('.slot');
        row.querySelector('.slot-adsense').hidden = sel.value !== 'adsense';
        row.querySelector('.slot-banner').hidden = sel.value !== 'banner';
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-adswitch]'), function (sw) {
      sw.addEventListener('change', function () {
        toast('Slot ' + sw.getAttribute('data-adswitch') + ' is ' + (sw.checked ? 'live' : 'closed') + ' on every page.');
      });
    });
    var saveAds = document.getElementById('saveAds');
    if (saveAds) saveAds.addEventListener('click', function () { toast('Ad settings saved.'); });

    /* push */
    var sendPush = document.getElementById('sendPush');
    if (sendPush) {
      sendPush.addEventListener('click', function () {
        var who = document.querySelector('[name=pushwho]:checked').value;
        toast('Alert queued for ' + who + ' subscribers. Android and desktop reach instantly, iPhone readers only after they install.');
      });
    }
  }

  /* ---------------------------------------------------------------- forms */

  function initForms() {
    Array.prototype.forEach.call(document.querySelectorAll('form[data-ack]'), function (f) {
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var msg = f.getAttribute('data-ack');
        toast(msg);
        f.reset();
      });
    });
  }

  /* ---------------------------------------------------------------- toast */

  var toastTimer = null;
  function toast(text) {
    var el = document.getElementById('toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.className = 'toast';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.textContent = text;
    el.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('is-on'); }, 3200);
  }

  /* ---------------------------------------------------------------- boot */

  function initAds() {
    var ads = document.querySelectorAll('[data-ad]');
    if (!ads.length) return;
    Array.prototype.forEach.call(ads, function (a) {
      a.addEventListener('click', function (e) {
        e.preventDefault();
        toast('Demo creative. ' + a.getAttribute('data-ad'));
      });
    });
  }

  /* ---------------------------------------------------------------- sticky column */

  /* The reader asked for the side column to keep its own last panel in view instead of
     riding away with the river. A sticky box freezes at its `top` offset, so pulling that
     offset negative (viewport height minus the box's own height) parks the box the moment
     its bottom edge reaches the bottom of the screen, and the middle column scrolls on. */
  function initStickyAside() {
    var aside = document.querySelector('.aside');
    if (!aside) return;

    function settle() {
      if (window.innerWidth < 1080) { aside.style.top = ''; return; }
      var base = aside.getAttribute('data-sticky-top') ? parseInt(aside.getAttribute('data-sticky-top'), 10) : null;
      if (base === null) {
        base = parseFloat(getComputedStyle(aside).top) || 0;
        aside.setAttribute('data-sticky-top', String(base));
      }
      var h = aside.offsetHeight;
      var pull = window.innerHeight - h - 16;
      aside.style.top = Math.min(base, pull) + 'px';
    }

    var tick = false;
    window.addEventListener('resize', function () {
      if (tick) return;
      tick = true;
      requestAnimationFrame(function () { tick = false; settle(); });
    });
    window.addEventListener('load', settle);
    settle();
  }

  document.addEventListener('DOMContentLoaded', function () {
    try {
      LANG = localStorage.getItem('news247.lang') === 'ne' ? 'ne' : 'en';
      var stored = localStorage.getItem('news247.theme');
      if (!stored && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) stored = 'dark';
      THEME = stored === 'dark' ? 'dark' : 'light';
    } catch (e) {}
    document.documentElement.setAttribute('data-theme', THEME);

    buildNav();
    buildFooter();
    initRiver();
    initAds();
    initSave();
    initTranslate();
    initShare();
    initAlerts();
    initSearch();
    initSavedPage();
    initAdmin();
    initForms();
    initStickyAside();
    applyLang();
  });

  window.News247 = { toast: toast, fmtViews: fmtViews, CATS: CATS, LABELS: LABELS };
})();
