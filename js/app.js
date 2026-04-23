/* ═══════════════════════════════════════════════════════════════
   SEB EXAM PORTAL — CORE ENGINE (app.js)
   Storage, Auth, SEB Detection, Logging, Theme, Toasts
   ═══════════════════════════════════════════════════════════════ */
'use strict';

const App = (function(){

  /* ═══ STORAGE KEYS ═══ */
  const K = {
    logs:        'seb_logs',
    sessions:    'seb_sessions',
    config:      'seb_config',
    curSid:      'seb_cur_session',
    students:    'seb_students',
    courses:     'seb_courses',
    quizzes:     'seb_quizzes',
    submissions: 'seb_submissions',
    theme:       'seb_theme',
    authStudent: 'seb_auth_student',
    authAdmin:   'seb_auth_admin',
  };

  /* ═══ DEFAULTS ═══ */
  const DEFAULT_CFG = {
    adminUser:     'admin',
    adminPassHash: btoa('admin123'),
    sebEnforce:    true,
    logFocus:      true,
    logClipboard:  true,
    logRightClick: true,
    logKeys:       true,
    siteName:      'SEB Exam Portal',
    siteUrl:       '',
    supabaseUrl:   '',
    supabaseKey:   '',
  };

  /* ═══ STORAGE HELPERS ═══ */
  const inMemoryDB = {};

  function sGet(k, fb){
    try{
      const raw = localStorage.getItem(k);
      if(raw !== null){
        const value = JSON.parse(raw);
        inMemoryDB[k] = value;
        return value;
      }
    }catch(e){}
    return inMemoryDB[k] !== undefined ? inMemoryDB[k] : fb;
  }
  function sSet(k,v){
    try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){ console.warn('Storage write failed:',e); }
    inMemoryDB[k] = v;
  }
  function sRemove(k){
    try{ localStorage.removeItem(k); }catch(e){}
    delete inMemoryDB[k];
  }

  async function loadDB(){
    const students = sGet(K.students, []);
    const courses = sGet(K.courses, []);
    const quizzes = sGet(K.quizzes, []);
    const submissions = sGet(K.submissions, []);
    const logs = sGet(K.logs, []);

    inMemoryDB[K.students] = Array.isArray(students) ? students : [];
    inMemoryDB[K.courses] = Array.isArray(courses) ? courses : [];
    inMemoryDB[K.quizzes] = Array.isArray(quizzes) ? quizzes : [];
    inMemoryDB[K.submissions] = Array.isArray(submissions) ? submissions : [];
    inMemoryDB[K.logs] = Array.isArray(logs) ? logs : [];

    if(typeof SupaDB!=='undefined'){
      SupaDB.autoInit();
      const res = await SupaDB.fetchSupabaseData();
      if(res.ok){
        sSet(K.students, Array.isArray(res.data.students) ? res.data.students : []);
        sSet(K.courses, Array.isArray(res.data.courses) ? res.data.courses : []);
        sSet(K.quizzes, Array.isArray(res.data.quizzes) ? res.data.quizzes : []);
        sSet(K.submissions, Array.isArray(res.data.submissions) ? res.data.submissions : []);
        sSet(K.logs, Array.isArray(res.data.logs) ? res.data.logs : []);
        return;
      }
    }
  }

  /* ═══ CONFIG ═══ */
  function getConfig(){ return Object.assign({}, DEFAULT_CFG, sGet(K.config, {})); }
  function saveConfig(patch){ sSet(K.config, Object.assign(getConfig(), patch)); }

  /* ═══ ID GENERATION ═══ */
  function genId(){
    return Date.now().toString(36) + Math.random().toString(36).slice(2,7).toUpperCase();
  }
  function uuid(){
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
      const r = Math.random()*16|0;
      return (c==='x'?r:(r&0x3|0x8)).toString(16);
    });
  }
  function normalizeStudentId(studentId){
    return String(studentId||'').trim().toUpperCase();
  }

  /** Auto-generate next student ID like STU000001, STU000002, etc. */
  function generateStudentId(){
    const students = getStudents();
    let maxNum = 0;
    students.forEach(s=>{
      const m = (s.studentId||'').match(/^STU(\d+)$/i);
      if(m) maxNum = Math.max(maxNum, parseInt(m[1],10));
    });
    const next = maxNum + 1;
    return 'STU' + String(next).padStart(6,'0');
  }

  /* ═══ SESSION ═══ */
  const SESSION_ID = (function(){
    let sid = sGet(K.curSid, '');
    if(!sid){ sid = genId(); sSet(K.curSid, sid); }
    const sessions = sGet(K.sessions, []);
    if(!sessions.find(s=>s.id===sid)){
      sessions.push({
        id: sid,
        startedAt: new Date().toISOString(),
        ua: navigator.userAgent,
        sebDetected: false,
        flagCount: 0,
        lastSeen: new Date().toISOString()
      });
      sSet(K.sessions, sessions);
    }
    return sid;
  })();

  function updateSession(patch){
    const sessions = sGet(K.sessions, []);
    const i = sessions.findIndex(s=>s.id===SESSION_ID);
    if(i>=0){ Object.assign(sessions[i], patch, {lastSeen: new Date().toISOString()}); sSet(K.sessions, sessions); }
  }

  function getSessions(){ return sGet(K.sessions, []); }
  function clearSessions(){ sSet(K.sessions, []); }

  /* ═══ LOGGING ═══ */
  function log(type, event, detail=''){
    const entry = { ts: new Date().toISOString(), type, event, detail, session: SESSION_ID };
    const logs = sGet(K.logs, []);
    logs.push(entry);
    if(logs.length > 5000) logs.splice(0, logs.length - 5000);
    sSet(K.logs, logs);
    if(typeof SupaDB!=='undefined') SupaDB.syncLog(entry);
    if(type==='WARN'||type==='ERROR'){
      const sessions = sGet(K.sessions,[]);
      const s = sessions.find(x=>x.id===SESSION_ID);
      if(s){ s.flagCount = (s.flagCount||0)+1; s.lastSeen=new Date().toISOString(); sSet(K.sessions,sessions); }
    }
  }
  function getLogs(){ return sGet(K.logs, []); }
  function clearLogs(){
    sSet(K.logs, []);
    log('ADMIN','logs_cleared','All logs deleted by admin');
  }

  /* ═══ SEB DETECTION ═══ */
  let _isSEB = false;
  function detectSEB(){
    const ua = navigator.userAgent || '';
    _isSEB = /SEB|SafeExamBrowser/i.test(ua)
        || typeof window.SafeExamBrowser !== 'undefined'
        || typeof window.onexamkeyboardshortcut !== 'undefined';
    return _isSEB;
  }
  function isSEB(){ return _isSEB; }
  function toggleSEB(){
    _isSEB = !_isSEB;
    updateSession({sebDetected:_isSEB});
    log('ADMIN','debug_toggle','Demo toggle: SEB set to '+(_isSEB?'ON':'OFF'));
    return _isSEB;
  }

  /* ═══ ANTI-CHEAT WATCHERS ═══ */
  function attachWatchers(){
    const c = getConfig();
    if(c.logFocus){
      window.addEventListener('blur', ()=> log('WARN','window_blur','Student switched away'));
      window.addEventListener('focus', ()=> log('SEB','window_focus_restored','Student returned'));
      document.addEventListener('visibilitychange', ()=>{
        if(document.hidden) log('WARN','tab_hidden','Exam tab hidden — possible tab switch');
        else log('SEB','tab_visible','Exam tab visible again');
      });
    }
    if(c.logRightClick){
      document.addEventListener('contextmenu', e=>{
        log('WARN','right_click','Context menu at '+Math.round(e.clientX)+','+Math.round(e.clientY));
        if(_isSEB) e.preventDefault();
      });
    }
    if(c.logClipboard){
      document.addEventListener('copy',  ()=> log('WARN','copy_attempt','Clipboard copy'));
      document.addEventListener('cut',   ()=> log('WARN','cut_attempt','Clipboard cut'));
      document.addEventListener('paste', ()=> log('WARN','paste_attempt','Clipboard paste'));
    }
    if(c.logKeys){
      document.addEventListener('keydown', e=>{
        const k = e.key.toLowerCase();
        if(e.ctrlKey||e.metaKey){
          const map={c:'copy',v:'paste',x:'cut',p:'print',s:'save',u:'view_source',a:'select_all',f:'find',j:'devtools'};
          if(map[k]) log('WARN','keyboard_shortcut','Ctrl+'+k.toUpperCase()+' ('+map[k]+')');
        }
        if(['f12','f5','f11','f10'].includes(k)){
          log('WARN','function_key','Pressed '+k.toUpperCase());
          if(_isSEB) e.preventDefault();
        }
      });
    }
    window.addEventListener('beforeprint', ()=> log('WARN','print_attempt','Tried to print'));
    setInterval(()=>{
      const diff = window.outerWidth - window.innerWidth;
      if(diff > 160) log('WARN','devtools_possible','Width diff '+diff+'px');
    }, 12000);
  }

  /* ═══ AUTHENTICATION — STUDENT ═══ */
  function getStudents(){ return sGet(K.students, []); }
  function saveStudents(arr){ sSet(K.students, arr); }
  function addStudent(s){
    const arr = getStudents();
    s.id = s.id || genId();
    s.studentId = normalizeStudentId(s.studentId || generateStudentId());
    s.password = s.password || btoa('student123');
    s.createdAt = new Date().toISOString();
    arr.push(s);
    saveStudents(arr);
    if(typeof SupaDB!=='undefined') SupaDB.syncStudent(s);
    return s;
  }
  function removeStudent(id){
    saveStudents(getStudents().filter(s=>s.id!==id));
    if(typeof SupaDB!=='undefined') SupaDB.syncDeleteStudent(id);
  }
  function updateStudent(id, patch){
    const arr = getStudents();
    const i = arr.findIndex(s=>s.id===id);
    if(i>=0){ Object.assign(arr[i], patch); saveStudents(arr); if(typeof SupaDB!=='undefined') SupaDB.syncStudent(arr[i]); }
  }

  function loginStudent(studentId, password){
    const students = getStudents();
    const normalizedId = normalizeStudentId(studentId);
    const s = students.find(x=> normalizeStudentId(x.studentId)===normalizedId);
    if(!s) return {ok:false, error:'Student ID not found'};
    if(s.password !== btoa(password)) return {ok:false, error:'Invalid password'};
    sSet(K.authStudent, {id:s.id, studentId:s.studentId, name:s.name, loginAt:new Date().toISOString()});
    log('INFO','student_login','Student logged in: '+s.name+' ('+s.studentId+')');
    return {ok:true, student:s};
  }
  function logoutStudent(){
    log('INFO','student_logout','Student logged out');
    sRemove(K.authStudent);
  }
  function getLoggedInStudent(){ return sGet(K.authStudent, null); }
  function requireStudent(){
    const s = getLoggedInStudent();
    if(!s){ window.location.href='login.html'; return null; }
    return s;
  }

  /* ═══ AUTHENTICATION — ADMIN ═══ */
  function loginAdmin(user, pass){
    const c = getConfig();
    if(user===c.adminUser && btoa(pass)===c.adminPassHash){
      sSet(K.authAdmin, {user, loginAt:new Date().toISOString()});
      log('ADMIN','admin_login','Successful login as: '+user);
      return {ok:true};
    }
    log('WARN','admin_login_fail','Failed attempt, user: '+user);
    return {ok:false, error:'Invalid credentials'};
  }
  function logoutAdmin(){
    log('ADMIN','admin_logout','Admin signed out');
    sRemove(K.authAdmin);
  }
  function getLoggedInAdmin(){ return sGet(K.authAdmin, null); }
  function requireAdmin(){
    const a = getLoggedInAdmin();
    if(!a){ window.location.href='login.html'; return null; }
    return a;
  }

  /* ═══ COURSES ═══ */
  function getCourses(){ return sGet(K.courses, []); }
  function saveCourses(arr){ sSet(K.courses, arr); }
  function addCourse(c){
    const arr = getCourses();
    c.id = c.id || genId();
    c.createdAt = new Date().toISOString();
    arr.push(c);
    saveCourses(arr);
    if(typeof SupaDB!=='undefined') SupaDB.syncCourse(c);
    log('ADMIN','course_created','Course: '+c.code+' — '+c.name);
    return c;
  }
  function updateCourse(id, patch){
    const arr = getCourses();
    const i = arr.findIndex(c=>c.id===id);
    if(i>=0){ Object.assign(arr[i], patch); saveCourses(arr); if(typeof SupaDB!=='undefined') SupaDB.syncCourse(arr[i]); }
  }
  function removeCourse(id){
    saveCourses(getCourses().filter(c=>c.id!==id));
    saveQuizzes(getQuizzes().filter(q=>q.courseId!==id));
    if(typeof SupaDB!=='undefined') SupaDB.syncDeleteCourse(id);
    log('ADMIN','course_deleted','Course ID: '+id);
  }

  /* ═══ QUIZZES ═══ */
  function getQuizzes(){ return sGet(K.quizzes, []); }
  function saveQuizzes(arr){ sSet(K.quizzes, arr); }
  function addQuiz(q){
    const arr = getQuizzes();
    q.id = q.id || genId();
    q.createdAt = new Date().toISOString();
    q.active = q.active !== undefined ? q.active : false;
    q.questions = q.questions || [];
    arr.push(q);
    saveQuizzes(arr);
    if(typeof SupaDB!=='undefined') SupaDB.syncQuiz(q);
    log('ADMIN','quiz_created','Quiz: '+q.title+' ('+q.questions.length+' questions)');
    return q;
  }
  function updateQuiz(id, patch){
    const arr = getQuizzes();
    const i = arr.findIndex(q=>q.id===id);
    if(i>=0){ Object.assign(arr[i], patch); saveQuizzes(arr); if(typeof SupaDB!=='undefined') SupaDB.syncQuiz(arr[i]); }
  }
  function removeQuiz(id){
    saveQuizzes(getQuizzes().filter(q=>q.id!==id));
    if(typeof SupaDB!=='undefined') SupaDB.syncDeleteQuiz(id);
    log('ADMIN','quiz_deleted','Quiz ID: '+id);
  }
  function getQuizById(id){ return getQuizzes().find(q=>q.id===id) || null; }
  function getQuizzesByCourse(courseId){ return getQuizzes().filter(q=>q.courseId===courseId); }

  /* ═══ SUBMISSIONS ═══ */
  function getSubmissions(){ return sGet(K.submissions, []); }
  function saveSubmissions(arr){ sSet(K.submissions, arr); }
  function addSubmission(sub){
    const arr = getSubmissions();
    sub.id = sub.id || genId();
    sub.submittedAt = new Date().toISOString();
    sub.reviewed = false;
    sub.published = false;
    sub.adminComments = '';
    sub.adminScore = null;
    arr.push(sub);
    saveSubmissions(arr);
    if(typeof SupaDB!=='undefined') SupaDB.syncSubmission(sub);
    log('INFO','exam_submitted','Student '+sub.studentId+' submitted quiz '+sub.quizId);
    return sub;
  }
  function updateSubmission(id, patch){
    const arr = getSubmissions();
    const i = arr.findIndex(s=>s.id===id);
    if(i>=0){ Object.assign(arr[i], patch); saveSubmissions(arr); if(typeof SupaDB!=='undefined') SupaDB.syncSubmission(arr[i]); }
  }
  function getSubmissionsByStudent(studentId){
    return getSubmissions().filter(s=>s.studentId===studentId);
  }
  function getSubmissionsByQuiz(quizId){
    return getSubmissions().filter(s=>s.quizId===quizId);
  }
  function getStudentQuizSubmission(studentId, quizId){
    return getSubmissions().find(s=>s.studentId===studentId && s.quizId===quizId) || null;
  }

  /* ═══ STUDENT ANALYTICS ═══ */
  function getStudentAnalytics(studentInternalId){
    const student = getStudents().find(s=>s.id===studentInternalId);
    const submissions = getSubmissionsByStudent(studentInternalId);
    const courses = getCourses();
    const quizzes = getQuizzes();

    const published = submissions.filter(s=>s.published);
    const totalQuizzes = submissions.length;
    const totalScore = published.reduce((a,s)=>a+s.score,0);
    const totalMax   = published.reduce((a,s)=>a+s.maxScore,0);
    const avgPct     = totalMax>0 ? Math.round((totalScore/totalMax)*100) : 0;
    const totalTime  = submissions.reduce((a,s)=>a+(s.timeSpent||0),0);
    const avgTime    = totalQuizzes>0 ? Math.round(totalTime/totalQuizzes) : 0;

    let passed=0, failed=0, bestPct=0, worstPct=100, bestQuiz='', worstQuiz='';
    published.forEach(s=>{
      const quiz = getQuizById(s.quizId);
      const pct = s.maxScore>0 ? Math.round((s.score/s.maxScore)*100) : 0;
      const pass = quiz && s.score >= (quiz.passingMarks||0);
      if(pass) passed++; else failed++;
      if(pct>=bestPct){ bestPct=pct; bestQuiz=quiz?quiz.title:''; }
      if(pct<=worstPct){ worstPct=pct; worstQuiz=quiz?quiz.title:''; }
    });
    const passRate = published.length>0 ? Math.round((passed/published.length)*100) : 0;
    if(!published.length){ bestPct=0; worstPct=0; }

    // Per-quiz detail rows (for CSV export)
    const details = submissions.map(s=>{
      const quiz = getQuizById(s.quizId);
      const course = quiz ? courses.find(c=>c.id===quiz.courseId) : null;
      const pct = s.maxScore>0 ? Math.round((s.score/s.maxScore)*100) : 0;
      return {
        quizTitle: quiz?quiz.title:'Unknown',
        courseCode: course?course.code:'-',
        score: s.score,
        maxScore: s.maxScore,
        percentage: pct,
        timeSpent: s.timeSpent||0,
        correct: s.correct||0,
        incorrect: s.incorrect||0,
        unanswered: s.unanswered||0,
        submittedAt: s.submittedAt,
        status: s.published ? (quiz && s.score>=(quiz.passingMarks||0)?'Passed':'Failed') : 'Pending',
        adminComments: s.adminComments||'',
      };
    });

    // Course breakdown
    const courseBreakdown = {};
    submissions.forEach(s=>{
      const quiz = getQuizById(s.quizId);
      if(!quiz) return;
      const course = courses.find(c=>c.id===quiz.courseId);
      const key = course ? course.code : 'Other';
      if(!courseBreakdown[key]) courseBreakdown[key] = {attempts:0,totalScore:0,totalMax:0};
      courseBreakdown[key].attempts++;
      if(s.published){ courseBreakdown[key].totalScore+=s.score; courseBreakdown[key].totalMax+=s.maxScore; }
    });

    return {
      student, totalQuizzes, published: published.length, pending: totalQuizzes-published.length,
      totalScore, totalMax, avgPct, passRate, passed, failed,
      bestPct, bestQuiz, worstPct, worstQuiz,
      totalTime, avgTime,
      details, courseBreakdown
    };
  }

  /* ═══ THEME ═══ */
  function getTheme(){ return sGet(K.theme, 'dark'); }
  function setTheme(t){
    sSet(K.theme, t);
    document.documentElement.setAttribute('data-theme', t);
  }
  function toggleTheme(){
    const t = getTheme()==='dark'?'light':'dark';
    setTheme(t);
    return t;
  }
  function initTheme(){
    setTheme(getTheme());
  }

  /* ═══ TOASTS ═══ */
  function showToast(msg, type='info'){
    let container = document.querySelector('.toast-container');
    if(!container){
      container = document.createElement('div');
      container.className='toast-container';
      document.body.appendChild(container);
    }
    const icons = {success:'✓',error:'✕',warning:'⚠',info:'ℹ'};
    const el = document.createElement('div');
    el.className = 'toast '+type;
    el.innerHTML = '<span>'+(icons[type]||'')+'</span> <span>'+msg+'</span>';
    container.appendChild(el);
    setTimeout(()=>{ if(el.parentNode) el.remove(); }, 3500);
  }

  /* ═══ UTILITIES ═══ */
  function formatTime(iso){
    try{
      const d=new Date(iso);
      return d.toLocaleDateString('en-GB',{day:'2-digit',month:'short'})
            +' '+d.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',second:'2-digit'});
    }catch(e){return iso||'—'}
  }
  function formatDuration(seconds){
    const h = Math.floor(seconds/3600);
    const m = Math.floor((seconds%3600)/60);
    const s = seconds%60;
    if(h>0) return h+'h '+String(m).padStart(2,'0')+'m';
    return m+'m '+String(s).padStart(2,'0')+'s';
  }
  function escHtml(s){
    const d=document.createElement('div');
    d.textContent=String(s||'');
    return d.innerHTML;
  }
  function exportCSV(filename, headers, rows){
    const csv = [headers.join(','),
      ...rows.map(r=>r.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(','))
    ].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv],{type:'text/csv'}));
    a.download = filename;
    a.click();
  }
  function exportJSON(filename, data){
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
    a.download = filename;
    a.click();
  }

  /* ═══ INIT HELPERS ═══ */
  function initHeader(activePage){
    const student = getLoggedInStudent();
    const admin = getLoggedInAdmin();
    // Update nav active state
    document.querySelectorAll('.nav-link').forEach(el=>{
      el.classList.toggle('active', el.dataset.page===activePage);
    });
    // Update SEB pill
    const pill = document.getElementById('sebPill');
    if(pill){
      pill.innerHTML = _isSEB
        ? '<span class="dot-indicator"></span> SEB Verified'
        : '<span class="dot-indicator"></span> Standard Browser';
      pill.className = 'pill '+(_isSEB?'safe':'unsafe');
    }
    // Theme toggle
    const themeBtn = document.getElementById('themeToggle');
    if(themeBtn){
      themeBtn.addEventListener('click', ()=>{
        const t = toggleTheme();
        themeBtn.textContent = t==='dark'?'☀️':'🌙';
      });
      themeBtn.textContent = getTheme()==='dark'?'☀️':'🌙';
    }
    // User info
    const userInfo = document.getElementById('userInfo');
    if(userInfo){
      if(student) userInfo.textContent = student.name;
      else if(admin) userInfo.textContent = '⚙ '+admin.user;
      else userInfo.textContent = '';
    }
  }

  /* ═══ SEED DATA ═══ */
  function seedDemoData(){
    // Auto-init Supabase if configured
    if(typeof SupaDB!=='undefined') SupaDB.autoInit();
    if(getStudents().length>0 || getCourses().length>0 || getQuizzes().length>0 || getSubmissions().length>0) return;

    // Add sample courses
    addCourse({code:'CS201',name:'Data Structures & Algorithms',professor:'Prof. A. Hassan',semester:'Spring 2025'});
    addCourse({code:'CS301',name:'Operating Systems',professor:'Dr. S. Ahmed',semester:'Spring 2025'});
    addCourse({code:'CS401',name:'Machine Learning',professor:'Prof. R. Khan',semester:'Spring 2025'});

    // Add default student
    addStudent({studentId:'STU001',name:'Test Student',password:btoa('student123'),email:'student@test.com'});

    // Add sample quiz for CS201
    const courses = getCourses();
    const cs201 = courses.find(c=>c.code==='CS201');
    if(cs201){
      addQuiz({
        courseId: cs201.id,
        title: 'Midterm Examination',
        description: 'Covers Weeks 1-8: arrays, linked lists, stacks, queues, trees, heaps, hash tables, and big-O analysis.',
        duration: 5400, // 90 minutes in seconds
        totalMarks: 60,
        passingMarks: 30,
        active: true,
        sebRequired: true,
        questions: [
          {id:'q1',text:'What is the worst-case time complexity of inserting an element into a max-heap of n elements?',type:'mcq',options:['O(1)','O(log n)','O(n)','O(n log n)'],answer:1,points:3,category:'Heaps'},
          {id:'q2',text:'Which traversal of a BST visits nodes in ascending sorted order?',type:'mcq',options:['Pre-order','Post-order','In-order','Level-order'],answer:2,points:3,category:'Trees'},
          {id:'q3',text:'A hash table uses separate chaining with load factor 0.75. Expected lookup time?',type:'mcq',options:['O(log n)','O(n)','O(1) amortized','O(√n)'],answer:2,points:3,category:'Hash Tables'},
          {id:'q4',text:'Which structure best implements an "undo" history in a text editor?',type:'mcq',options:['Queue','Stack','Min-heap','Hash table'],answer:1,points:3,category:'Stacks'},
          {id:'q5',text:'What is the space complexity of merge sort on an array of n elements?',type:'mcq',options:['O(1)','O(log n)','O(n)','O(n²)'],answer:2,points:3,category:'Sorting'},
          {id:'q6',text:'In a doubly linked list, deleting a node with a known pointer takes what time?',type:'mcq',options:['O(1)','O(log n)','O(n)','O(n²)'],answer:0,points:3,category:'Linked Lists'},
          {id:'q7',text:'Which data structure is used in BFS (Breadth-First Search)?',type:'mcq',options:['Stack','Queue','Priority Queue','Dequeue'],answer:1,points:3,category:'Trees'},
          {id:'q8',text:'The worst case number of comparisons in binary search on a sorted array of 1024 elements?',type:'mcq',options:['10','11','512','1024'],answer:1,points:3,category:'Searching'},
          {id:'q9',text:'AVL tree is an example of:',type:'mcq',options:['Complete binary tree','Self-balancing BST','B-tree','Red-black tree'],answer:1,points:3,category:'Trees'},
          {id:'q10',text:'What is the time complexity of building a heap from an unsorted array?',type:'mcq',options:['O(n)','O(n log n)','O(n²)','O(log n)'],answer:0,points:3,category:'Heaps'},
        ]
      });
    }
    log('INFO','demo_data_seeded','Sample courses, student, and quiz created');
  }

  /* ═══ PUBLIC API ═══ */
  return {
    K, SESSION_ID,
    sGet, sSet, sRemove,
    getConfig, saveConfig,
    genId, uuid, generateStudentId,
    updateSession, getSessions, clearSessions,
    log, getLogs, clearLogs,
    detectSEB, isSEB, toggleSEB,
    attachWatchers,
    getStudents, saveStudents, addStudent, removeStudent, updateStudent,
    loginStudent, logoutStudent, getLoggedInStudent, requireStudent,
    loginAdmin, logoutAdmin, getLoggedInAdmin, requireAdmin,
    getCourses, saveCourses, addCourse, updateCourse, removeCourse,
    getQuizzes, saveQuizzes, addQuiz, updateQuiz, removeQuiz, getQuizById, getQuizzesByCourse,
    getSubmissions, saveSubmissions, addSubmission, updateSubmission,
    getSubmissionsByStudent, getSubmissionsByQuiz, getStudentQuizSubmission,
    getStudentAnalytics,
    getTheme, setTheme, toggleTheme, initTheme,
    showToast, formatTime, formatDuration, escHtml,
    exportCSV, exportJSON,
    initHeader, seedDemoData, loadDB,
  };
})();
