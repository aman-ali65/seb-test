/* ═══════════════════════════════════════════════════════════════
   SEB EXAM PORTAL — SUPABASE CLIENT (supabase-client.js)
   Hybrid: localStorage (primary) + Supabase (sync)
   ═══════════════════════════════════════════════════════════════ */
'use strict';

const SupaDB = (function(){

  let _client = null;
  let _connected = false;
  let _url = '';
  let _key = '';

  /* ═══ INIT ═══ */
  function init(url, key){
    if(!url || !key){ _connected=false; _client=null; return false; }
    _url = url.replace(/\/$/,'');
    _key = key;
    _connected = true;
    _client = { url:_url, key:_key };
    return true;
  }

  function isConnected(){ return _connected && _client!==null; }

  /* ═══ REST HELPERS (no SDK needed) ═══ */
  function headers(){
    return {
      'apikey': _key,
      'Authorization': 'Bearer '+_key,
      'Content-Type': 'application/json',
      'Prefer': 'return=representation'
    };
  }

  async function query(table, method, body, filter){
    if(!isConnected()) return null;
    let endpoint = _url+'/rest/v1/'+table;
    if(filter) endpoint += '?'+filter;

    const opts = { method, headers: headers() };
    if(body && (method==='POST'||method==='PATCH')) opts.body = JSON.stringify(body);

    try {
      const res = await fetch(endpoint, opts);
      if(!res.ok){
        const errText = await res.text();
        console.warn('[SupaDB]',method,table,'Error:',res.status, errText);
        return null;
      }
      const text = await res.text();
      return text ? JSON.parse(text) : [];
    } catch(e){
      console.warn('[SupaDB] Network error:',e.message);
      return null;
    }
  }

  /* ═══ TABLE OPERATIONS ═══ */

  // -- SELECT
  async function select(table, filter){
    return await query(table,'GET',null,filter||'order=id');
  }

  // -- INSERT (upsert)
  async function upsert(table, data){
    const h = headers();
    h['Prefer'] = 'resolution=merge-duplicates,return=representation';
    try {
      const res = await fetch(_url+'/rest/v1/'+table, {
        method:'POST', headers:h, body: JSON.stringify(Array.isArray(data)?data:[data])
      });
      if(!res.ok){ console.warn('[SupaDB] upsert',table,res.status,await res.text()); return null; }
      return await res.json();
    }catch(e){ console.warn('[SupaDB] upsert error:',e.message); return null; }
  }

  // -- UPDATE
  async function update(table, id, patch){
    return await query(table,'PATCH',patch,'id=eq.'+encodeURIComponent(id));
  }

  // -- DELETE
  async function remove(table, id){
    return await query(table,'DELETE',null,'id=eq.'+encodeURIComponent(id));
  }

  // -- DELETE ALL (for logs/sessions)
  async function truncate(table){
    return await query(table,'DELETE',null,'id=gt.0');
  }

  /* ═══ SYNC: localStorage → Supabase ═══ */
  async function pushLocalToSupabase(){
    if(!isConnected()) return {ok:false, error:'Not connected'};

    const results = [];

    // Students
    const students = JSON.parse(localStorage.getItem('seb_students')||'[]');
    if(students.length){
      const mapped = students.map(s=>({
        id: s.id,
        student_id: s.studentId,
        name: s.name,
        email: s.email||'',
        password: s.password,
        created_at: s.createdAt || new Date().toISOString()
      }));
      const r = await upsert('students', mapped);
      results.push({table:'students', count:mapped.length, ok:r!==null});
    }

    // Courses
    const courses = JSON.parse(localStorage.getItem('seb_courses')||'[]');
    if(courses.length){
      const mapped = courses.map(c=>({
        id: c.id,
        code: c.code,
        name: c.name,
        professor: c.professor||'',
        semester: c.semester||'',
        created_at: c.createdAt || new Date().toISOString()
      }));
      const r = await upsert('courses', mapped);
      results.push({table:'courses', count:mapped.length, ok:r!==null});
    }

    // Quizzes
    const quizzes = JSON.parse(localStorage.getItem('seb_quizzes')||'[]');
    if(quizzes.length){
      const mapped = quizzes.map(q=>({
        id: q.id,
        course_id: q.courseId,
        title: q.title,
        description: q.description||'',
        duration: q.duration||3600,
        total_marks: q.totalMarks||0,
        passing_marks: q.passingMarks||0,
        active: q.active||false,
        seb_required: q.sebRequired||false,
        questions: q.questions||[],
        created_at: q.createdAt || new Date().toISOString()
      }));
      const r = await upsert('quizzes', mapped);
      results.push({table:'quizzes', count:mapped.length, ok:r!==null});
    }

    // Submissions
    const subs = JSON.parse(localStorage.getItem('seb_submissions')||'[]');
    if(subs.length){
      const mapped = subs.map(s=>({
        id: s.id,
        student_id: s.studentId,
        student_name: s.studentName||'',
        quiz_id: s.quizId,
        quiz_title: s.quizTitle||'',
        course_id: s.courseId||'',
        answers: s.answers||{},
        score: s.score||0,
        max_score: s.maxScore||0,
        percentage: s.percentage||0,
        correct: s.correct||0,
        incorrect: s.incorrect||0,
        unanswered: s.unanswered||0,
        details: s.details||[],
        time_spent: s.timeSpent||0,
        started_at: s.startedAt,
        submitted_at: s.submittedAt,
        reviewed: s.reviewed||false,
        published: s.published||false,
        admin_comments: s.adminComments||'',
        admin_score: s.adminScore
      }));
      const r = await upsert('submissions', mapped);
      results.push({table:'submissions', count:mapped.length, ok:r!==null});
    }

    // Logs (insert, not upsert since they have auto-increment IDs)
    const logs = JSON.parse(localStorage.getItem('seb_logs')||'[]');
    if(logs.length){
      const mapped = logs.slice(-200).map(l=>({
        ts: l.ts,
        type: l.type||'INFO',
        event: l.event||'',
        detail: l.detail||'',
        session: l.session||''
      }));
      // Clear and re-insert to avoid duplicates
      await truncate('logs');
      const r = await upsert('logs', mapped);
      results.push({table:'logs', count:mapped.length, ok:r!==null});
    }

    return {ok:true, results};
  }

  /* ═══ SYNC: Supabase → localStorage ═══ */
  async function pullSupabaseToLocal(){
    if(!isConnected()) return {ok:false, error:'Not connected'};

    // Students
    const students = await select('students','order=created_at');
    if(students){
      const mapped = students.map(s=>({
        id: s.id,
        studentId: s.student_id,
        name: s.name,
        email: s.email||'',
        password: s.password,
        createdAt: s.created_at
      }));
      localStorage.setItem('seb_students', JSON.stringify(mapped));
    }

    // Courses
    const courses = await select('courses','order=created_at');
    if(courses){
      const mapped = courses.map(c=>({
        id: c.id,
        code: c.code,
        name: c.name,
        professor: c.professor||'',
        semester: c.semester||'',
        createdAt: c.created_at
      }));
      localStorage.setItem('seb_courses', JSON.stringify(mapped));
    }

    // Quizzes
    const quizzes = await select('quizzes','order=created_at');
    if(quizzes){
      const mapped = quizzes.map(q=>({
        id: q.id,
        courseId: q.course_id,
        title: q.title,
        description: q.description||'',
        duration: q.duration||3600,
        totalMarks: q.total_marks||0,
        passingMarks: q.passing_marks||0,
        active: q.active||false,
        sebRequired: q.seb_required||false,
        questions: q.questions||[],
        createdAt: q.created_at
      }));
      localStorage.setItem('seb_quizzes', JSON.stringify(mapped));
    }

    // Submissions
    const subs = await select('submissions','order=submitted_at');
    if(subs){
      const mapped = subs.map(s=>({
        id: s.id,
        studentId: s.student_id,
        studentName: s.student_name||'',
        quizId: s.quiz_id,
        quizTitle: s.quiz_title||'',
        courseId: s.course_id||'',
        answers: s.answers||{},
        score: s.score||0,
        maxScore: s.max_score||0,
        percentage: s.percentage||0,
        correct: s.correct||0,
        incorrect: s.incorrect||0,
        unanswered: s.unanswered||0,
        details: s.details||[],
        timeSpent: s.time_spent||0,
        startedAt: s.started_at,
        submittedAt: s.submitted_at,
        reviewed: s.reviewed||false,
        published: s.published||false,
        adminComments: s.admin_comments||'',
        adminScore: s.admin_score
      }));
      localStorage.setItem('seb_submissions', JSON.stringify(mapped));
    }

    return {ok:true};
  }

  /* ═══ LIVE SYNC HELPERS ═══ */
  // Call these after any write operation to sync to Supabase in background

  function syncStudent(studentObj){
    if(!isConnected()) return;
    upsert('students', {
      id: studentObj.id,
      student_id: studentObj.studentId,
      name: studentObj.name,
      email: studentObj.email||'',
      password: studentObj.password,
      created_at: studentObj.createdAt || new Date().toISOString()
    }).catch(()=>{});
  }

  function syncCourse(courseObj){
    if(!isConnected()) return;
    upsert('courses', {
      id: courseObj.id,
      code: courseObj.code,
      name: courseObj.name,
      professor: courseObj.professor||'',
      semester: courseObj.semester||'',
      created_at: courseObj.createdAt || new Date().toISOString()
    }).catch(()=>{});
  }

  function syncQuiz(quizObj){
    if(!isConnected()) return;
    upsert('quizzes', {
      id: quizObj.id,
      course_id: quizObj.courseId,
      title: quizObj.title,
      description: quizObj.description||'',
      duration: quizObj.duration||3600,
      total_marks: quizObj.totalMarks||0,
      passing_marks: quizObj.passingMarks||0,
      active: quizObj.active||false,
      seb_required: quizObj.sebRequired||false,
      questions: quizObj.questions||[],
      created_at: quizObj.createdAt || new Date().toISOString()
    }).catch(()=>{});
  }

  function syncSubmission(subObj){
    if(!isConnected()) return;
    upsert('submissions', {
      id: subObj.id,
      student_id: subObj.studentId,
      student_name: subObj.studentName||'',
      quiz_id: subObj.quizId,
      quiz_title: subObj.quizTitle||'',
      course_id: subObj.courseId||'',
      answers: subObj.answers||{},
      score: subObj.score||0,
      max_score: subObj.maxScore||0,
      percentage: subObj.percentage||0,
      correct: subObj.correct||0,
      incorrect: subObj.incorrect||0,
      unanswered: subObj.unanswered||0,
      details: subObj.details||[],
      time_spent: subObj.timeSpent||0,
      started_at: subObj.startedAt,
      submitted_at: subObj.submittedAt,
      reviewed: subObj.reviewed||false,
      published: subObj.published||false,
      admin_comments: subObj.adminComments||'',
      admin_score: subObj.adminScore
    }).catch(()=>{});
  }

  function syncLog(logObj){
    if(!isConnected()) return;
    upsert('logs', {
      ts: logObj.ts,
      type: logObj.type||'INFO',
      event: logObj.event||'',
      detail: logObj.detail||'',
      session: logObj.session||''
    }).catch(()=>{});
  }

  function syncDeleteStudent(id){ if(isConnected()) remove('students', id).catch(()=>{}); }
  function syncDeleteCourse(id){ if(isConnected()) remove('courses', id).catch(()=>{}); }
  function syncDeleteQuiz(id){ if(isConnected()) remove('quizzes', id).catch(()=>{}); }

  /* ═══ TEST CONNECTION ═══ */
  async function testConnection(url, key){
    try {
      const res = await fetch(url.replace(/\/$/,'')+'/rest/v1/config?id=eq.1', {
        headers: { 'apikey':key, 'Authorization':'Bearer '+key }
      });
      return res.ok;
    } catch(e){ return false; }
  }

  /* ═══ AUTO-INIT FROM CONFIG ═══ */
  function autoInit(){
    try {
      const cfg = JSON.parse(localStorage.getItem('seb_config')||'{}');
      if(cfg.supabaseUrl && cfg.supabaseKey){
        return init(cfg.supabaseUrl, cfg.supabaseKey);
      }
    }catch(e){}
    return false;
  }

  /* ═══ PUBLIC API ═══ */
  return {
    init, isConnected, autoInit, testConnection,
    select, upsert, update, remove, truncate,
    pushLocalToSupabase, pullSupabaseToLocal,
    syncStudent, syncCourse, syncQuiz, syncSubmission, syncLog,
    syncDeleteStudent, syncDeleteCourse, syncDeleteQuiz,
  };
})();
