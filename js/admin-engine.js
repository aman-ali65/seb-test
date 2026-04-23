/* ═══════════════════════════════════════════════════════════════
   SEB EXAM PORTAL — ADMIN ENGINE (admin-engine.js)
   Analytics, Sitemap/Schema generation, Data backup/restore
   ═══════════════════════════════════════════════════════════════ */
'use strict';

const AdminEngine = (function(){

  /* ═══ ANALYTICS ═══ */
  function getAnalytics(){
    const logs = App.getLogs();
    const sessions = App.getSessions();
    const students = App.getStudents();
    const courses = App.getCourses();
    const quizzes = App.getQuizzes();
    const submissions = App.getSubmissions();

    const warns = logs.filter(l=>l.type==='WARN').length;
    const sebEvents = logs.filter(l=>l.type==='SEB').length;
    const sebSessions = sessions.filter(s=>s.sebDetected).length;
    const reviewed = submissions.filter(s=>s.reviewed).length;
    const published = submissions.filter(s=>s.published).length;

    // Avg score
    let avgScore = 0;
    const scored = submissions.filter(s=>s.score!==undefined && s.score!==null && s.maxScore>0);
    if(scored.length){
      avgScore = Math.round(scored.reduce((sum,s)=>sum+(s.score/s.maxScore)*100, 0) / scored.length);
    }

    // Activity by hour (last 24h)
    const now = Date.now();
    const hourly = new Array(24).fill(0);
    logs.forEach(l=>{
      const diff = now - new Date(l.ts).getTime();
      if(diff < 86400000){
        const h = new Date(l.ts).getHours();
        hourly[h]++;
      }
    });

    return {
      totalLogs: logs.length,
      totalWarnings: warns,
      totalSebEvents: sebEvents,
      totalSessions: sessions.length,
      sebCompliance: sessions.length>0 ? Math.round((sebSessions/sessions.length)*100) : 0,
      totalStudents: students.length,
      totalCourses: courses.length,
      totalQuizzes: quizzes.length,
      totalSubmissions: submissions.length,
      reviewedSubmissions: reviewed,
      publishedSubmissions: published,
      pendingReview: submissions.length - reviewed,
      avgScore,
      hourlyActivity: hourly,
    };
  }

  /* ═══ SITEMAP GENERATOR ═══ */
  function generateSitemap(baseUrl){
    const pages = ['index.html','login.html','exam.html','results.html','admin.html'];
    const now = new Date().toISOString().split('T')[0];

    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    xml += '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
    pages.forEach(p=>{
      const url = baseUrl ? baseUrl.replace(/\/$/,'') + '/' + p : p;
      xml += '  <url>\n';
      xml += '    <loc>'+escXml(url)+'</loc>\n';
      xml += '    <lastmod>'+now+'</lastmod>\n';
      xml += '    <changefreq>weekly</changefreq>\n';
      xml += '    <priority>'+(p==='index.html'?'1.0':'0.8')+'</priority>\n';
      xml += '  </url>\n';
    });
    xml += '</urlset>';
    return xml;
  }

  /* ═══ ROBOTS.TXT GENERATOR ═══ */
  function generateRobots(baseUrl){
    let txt = 'User-agent: *\n';
    txt += 'Allow: /\n';
    txt += 'Disallow: /admin.html\n\n';
    if(baseUrl) txt += 'Sitemap: '+baseUrl.replace(/\/$/,'')+'/sitemap.xml\n';
    return txt;
  }

  /* ═══ SCHEMA.ORG JSON-LD ═══ */
  function generateSchema(courseName, quizTitle, description){
    return JSON.stringify({
      "@context": "https://schema.org",
      "@type": "Quiz",
      "name": quizTitle || "Exam",
      "description": description || "Online examination portal",
      "educationalLevel": "University",
      "about": {
        "@type": "Course",
        "name": courseName || "Course"
      },
      "provider": {
        "@type": "Organization",
        "name": "SEB Exam Portal"
      },
      "dateCreated": new Date().toISOString().split('T')[0],
      "interactivityType": "active",
      "learningResourceType": "Assessment"
    }, null, 2);
  }

  /* ═══ FULL DATA EXPORT/IMPORT ═══ */
  function exportAllData(){
    const data = {};
    for(const key in App.K){
      data[App.K[key]] = App.sGet(App.K[key], null);
    }
    return data;
  }

  function importAllData(data){
    if(!data || typeof data !== 'object') return {ok:false, error:'Invalid data format'};
    let count = 0;
    for(const key in data){
      if(data[key] !== null){
        App.sSet(key, data[key]);
        count++;
      }
    }
    App.log('ADMIN','data_imported','Imported '+count+' storage keys');
    return {ok:true, count};
  }

  /* ═══ STUDENT BULK IMPORT (CSV) ═══ */
  function importStudentsCSV(csvStr){
    const lines = csvStr.trim().split(/\r?\n/);
    if(lines.length<2) return {ok:false, error:'CSV needs header + data rows'};

    const headers = lines[0].split(',').map(h=>h.toLowerCase().trim());
    const students = [];
    for(let i=1; i<lines.length; i++){
      if(!lines[i].trim()) continue;
      const vals = lines[i].split(',').map(v=>v.trim().replace(/^"|"$/g,''));
      const row = {};
      headers.forEach((h,j)=> row[h]=vals[j]||'');

      const sid = row['studentid'] || row['id'] || row['sid'] || '';
      const name = row['name'] || row['fullname'] || row['student'] || '';
      if(!sid || !name) continue;

      students.push({
        studentId: sid,
        name: name,
        email: row['email'] || '',
        password: btoa(row['password'] || 'student123'),
      });
    }

    if(!students.length) return {ok:false, error:'No valid students found'};

    // Add new students (skip existing)
    const existing = App.getStudents();
    const existingIds = new Set(existing.map(s=>s.studentId));
    let added = 0;
    students.forEach(s=>{
      if(!existingIds.has(s.studentId)){
        App.addStudent(s);
        added++;
      }
    });

    return {ok:true, total:students.length, added, skipped:students.length-added};
  }

  /* ═══ HELPERS ═══ */
  function escXml(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

  /* ═══ PUBLIC API ═══ */
  return {
    getAnalytics,
    generateSitemap, generateRobots, generateSchema,
    exportAllData, importAllData,
    importStudentsCSV,
  };
})();
