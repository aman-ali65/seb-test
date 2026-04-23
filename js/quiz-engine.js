/* ═══════════════════════════════════════════════════════════════
   SEB EXAM PORTAL — QUIZ ENGINE (quiz-engine.js)
   XML/CSV/JSON import, timer, scoring, validation
   ═══════════════════════════════════════════════════════════════ */
'use strict';

const QuizEngine = (function(){

  /* ═══ IMPORT: XML ═══ */
  function parseXML(xmlStr){
    const parser = new DOMParser();
    const doc = parser.parseFromString(xmlStr, 'text/xml');
    const errors = doc.querySelectorAll('parsererror');
    if(errors.length) return {ok:false, error:'Invalid XML: '+errors[0].textContent};

    const questions = [];
    const qNodes = doc.querySelectorAll('question');
    if(!qNodes.length) return {ok:false, error:'No <question> elements found in XML'};

    qNodes.forEach((node, idx)=>{
      const text = getNodeText(node, 'text') || getNodeText(node, 'title') || '';
      const type = (getNodeText(node, 'type') || 'mcq').toLowerCase();
      const points = parseInt(getNodeText(node, 'points') || getNodeText(node, 'marks') || '1');
      const category = getNodeText(node, 'category') || getNodeText(node, 'topic') || '';
      const answer = getNodeText(node, 'answer') || getNodeText(node, 'correct') || '0';

      const options = [];
      const optNodes = node.querySelectorAll('option, choice, opt');
      optNodes.forEach(o=> options.push(o.textContent.trim()));

      // If no option nodes, try <options> comma-separated
      if(!options.length){
        const optStr = getNodeText(node, 'options');
        if(optStr) optStr.split(',').forEach(o=> options.push(o.trim()));
      }

      let answerIdx = parseInt(answer);
      if(isNaN(answerIdx)){
        // Try letter: A=0, B=1, etc.
        answerIdx = answer.toUpperCase().charCodeAt(0) - 65;
      }

      questions.push({
        id: 'q'+(idx+1),
        text: text,
        type: type,
        options: options,
        answer: answerIdx,
        points: isNaN(points)?1:points,
        category: category
      });
    });

    // Extract quiz metadata if available
    const quizNode = doc.querySelector('quiz');
    const meta = {};
    if(quizNode){
      meta.title = quizNode.getAttribute('title') || getNodeText(quizNode, 'title') || '';
      meta.description = getNodeText(quizNode, 'description') || '';
      meta.duration = parseInt(getNodeText(quizNode, 'duration') || '0');
      meta.totalMarks = parseInt(getNodeText(quizNode, 'totalMarks') || getNodeText(quizNode, 'total') || '0');
      meta.passingMarks = parseInt(getNodeText(quizNode, 'passingMarks') || '0');
    }

    return {ok:true, questions, meta};
  }

  function getNodeText(parent, tag){
    const el = parent.querySelector(':scope > '+tag);
    return el ? el.textContent.trim() : '';
  }

  /* ═══ IMPORT: CSV ═══ */
  function parseCSV(csvStr){
    const lines = csvStr.trim().split(/\r?\n/);
    if(lines.length < 2) return {ok:false, error:'CSV must have at least a header row and one data row'};

    const headers = parseCSVLine(lines[0]).map(h=>h.toLowerCase().trim());
    const required = ['question'];
    for(const r of required){
      if(!headers.some(h=>h.includes(r))) return {ok:false, error:'Missing required column: '+r};
    }

    const questions = [];
    for(let i=1; i<lines.length; i++){
      if(!lines[i].trim()) continue;
      const vals = parseCSVLine(lines[i]);
      const row = {};
      headers.forEach((h,j)=> row[h]=vals[j]||'');

      const text = row['question'] || row['text'] || '';
      if(!text) continue;

      const options = [];
      // Try optionA,optionB,optionC,optionD or option1..option6
      ['optiona','optionb','optionc','optiond','optione','optionf',
       'option1','option2','option3','option4','option5','option6',
       'a','b','c','d','e','f'].forEach(k=>{
        if(row[k] && row[k].trim()) options.push(row[k].trim());
      });

      // fallback: 'options' column comma-separated
      if(!options.length && row['options']){
        row['options'].split('|').forEach(o=>{
          if(o.trim()) options.push(o.trim());
        });
      }

      let answer = row['answer'] || row['correct'] || row['correctanswer'] || '0';
      let answerIdx = parseInt(answer);
      if(isNaN(answerIdx)){
        answerIdx = answer.toUpperCase().charCodeAt(0) - 65;
      }

      questions.push({
        id: 'q'+i,
        text: text,
        type: (row['type']||'mcq').toLowerCase(),
        options: options,
        answer: isNaN(answerIdx)?0:answerIdx,
        points: parseInt(row['points']||row['marks']||'1')||1,
        category: row['category']||row['topic']||''
      });
    }

    if(!questions.length) return {ok:false, error:'No valid questions found in CSV'};
    return {ok:true, questions, meta:{}};
  }

  function parseCSVLine(line){
    const result = [];
    let current = '';
    let inQuotes = false;
    for(let i=0; i<line.length; i++){
      const ch = line[i];
      if(inQuotes){
        if(ch==='"' && line[i+1]==='"'){ current+='"'; i++; }
        else if(ch==='"') inQuotes=false;
        else current+=ch;
      } else {
        if(ch==='"') inQuotes=true;
        else if(ch===','){result.push(current); current='';}
        else current+=ch;
      }
    }
    result.push(current);
    return result;
  }

  /* ═══ IMPORT: JSON ═══ */
  function parseJSON(jsonStr){
    try{
      const data = JSON.parse(jsonStr);
      let questions = [];
      let meta = {};

      if(Array.isArray(data)){
        questions = data;
      } else if(data.questions && Array.isArray(data.questions)){
        questions = data.questions;
        meta = {title:data.title, description:data.description, duration:data.duration, totalMarks:data.totalMarks, passingMarks:data.passingMarks};
      } else {
        return {ok:false, error:'JSON must be an array of questions or an object with a "questions" array'};
      }

      questions = questions.map((q,i)=>({
        id: q.id || 'q'+(i+1),
        text: q.text || q.question || '',
        type: (q.type || 'mcq').toLowerCase(),
        options: q.options || [],
        answer: typeof q.answer==='number'?q.answer:(typeof q.correct==='number'?q.correct:0),
        points: q.points || q.marks || 1,
        category: q.category || q.topic || ''
      }));

      if(!questions.length) return {ok:false, error:'No questions found in JSON'};
      return {ok:true, questions, meta};
    }catch(e){
      return {ok:false, error:'Invalid JSON: '+e.message};
    }
  }

  /* ═══ VALIDATE QUESTIONS ═══ */
  function validateQuestions(questions){
    const issues = [];
    const seen = new Set();

    questions.forEach((q,i)=>{
      const num = i+1;
      if(!q.text || !q.text.trim()) issues.push('Q'+num+': Missing question text');
      if(!q.options || q.options.length<2) issues.push('Q'+num+': Need at least 2 options');
      if(q.answer===undefined || q.answer===null) issues.push('Q'+num+': No correct answer specified');
      if(q.options && (q.answer<0 || q.answer>=q.options.length)) issues.push('Q'+num+': Answer index '+q.answer+' out of range (0-'+(q.options.length-1)+')');
      if(q.points<=0) issues.push('Q'+num+': Points must be > 0');
      const key = q.text.toLowerCase().trim();
      if(seen.has(key)) issues.push('Q'+num+': Duplicate question detected');
      seen.add(key);
    });

    return {valid: issues.length===0, issues};
  }

  /* ═══ EXPORT QUESTIONS ═══ */
  function exportAsXML(quiz){
    let xml = '<?xml version="1.0" encoding="UTF-8"?>\n';
    xml += '<quiz title="'+escAttr(quiz.title)+'" duration="'+(quiz.duration||0)+'" totalMarks="'+(quiz.totalMarks||0)+'">\n';
    if(quiz.description) xml += '  <description>'+escXml(quiz.description)+'</description>\n';
    (quiz.questions||[]).forEach(q=>{
      xml += '  <question>\n';
      xml += '    <text>'+escXml(q.text)+'</text>\n';
      xml += '    <type>'+escXml(q.type)+'</type>\n';
      xml += '    <points>'+q.points+'</points>\n';
      xml += '    <category>'+escXml(q.category||'')+'</category>\n';
      xml += '    <answer>'+q.answer+'</answer>\n';
      (q.options||[]).forEach(o=>{
        xml += '    <option>'+escXml(o)+'</option>\n';
      });
      xml += '  </question>\n';
    });
    xml += '</quiz>';
    return xml;
  }

  function exportAsCSV(quiz){
    let csv = 'question,optionA,optionB,optionC,optionD,answer,points,category,type\n';
    (quiz.questions||[]).forEach(q=>{
      const opts = q.options||[];
      csv += [q.text,opts[0]||'',opts[1]||'',opts[2]||'',opts[3]||'',q.answer,q.points,q.category||'',q.type||'mcq']
        .map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',')+'\n';
    });
    return csv;
  }

  function exportAsJSON(quiz){
    return JSON.stringify({
      title: quiz.title,
      description: quiz.description,
      duration: quiz.duration,
      totalMarks: quiz.totalMarks,
      passingMarks: quiz.passingMarks,
      questions: quiz.questions
    }, null, 2);
  }

  /* ═══ SCORING ═══ */
  function scoreQuiz(questions, answers){
    let correct = 0, incorrect = 0, unanswered = 0, score = 0, maxScore = 0;
    const details = [];

    questions.forEach((q,i)=>{
      const studentAns = answers[q.id];
      maxScore += (q.points||1);
      const isCorrect = studentAns!==undefined && studentAns!==null && parseInt(studentAns)===q.answer;

      if(studentAns===undefined || studentAns===null){
        unanswered++;
        details.push({qId:q.id, status:'unanswered', student:null, correct:q.answer, points:0, maxPoints:q.points||1});
      } else if(isCorrect){
        correct++;
        score += (q.points||1);
        details.push({qId:q.id, status:'correct', student:parseInt(studentAns), correct:q.answer, points:q.points||1, maxPoints:q.points||1});
      } else {
        incorrect++;
        details.push({qId:q.id, status:'incorrect', student:parseInt(studentAns), correct:q.answer, points:0, maxPoints:q.points||1});
      }
    });

    const percentage = maxScore>0 ? Math.round((score/maxScore)*100) : 0;

    return {score, maxScore, correct, incorrect, unanswered, percentage, details, total:questions.length};
  }

  /* ═══ TIMER ═══ */
  function createTimer(durationSeconds, onTick, onEnd){
    let remaining = durationSeconds;
    let interval = null;
    let started = false;

    function tick(){
      if(remaining<=0){
        clearInterval(interval);
        onEnd();
        return;
      }
      remaining--;
      onTick(remaining, durationSeconds);
    }

    return {
      start(){ if(!started){ started=true; interval=setInterval(tick,1000); } },
      stop(){ clearInterval(interval); },
      getRemaining(){ return remaining; },
      setRemaining(s){ remaining=s; },
      format(){
        const h=Math.floor(remaining/3600);
        const m=Math.floor((remaining%3600)/60);
        const s=remaining%60;
        if(h>0) return String(h).padStart(2,'0')+':'+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0');
        return String(m).padStart(2,'0')+':'+String(s).padStart(2,'0');
      }
    };
  }

  /* ═══ SAMPLE TEMPLATES ═══ */
  function getSampleXML(){
    return `<?xml version="1.0" encoding="UTF-8"?>
<quiz title="Sample Quiz" duration="3600" totalMarks="30">
  <description>A sample quiz template</description>
  <question>
    <text>What is 2 + 2?</text>
    <type>mcq</type>
    <points>3</points>
    <category>Math</category>
    <answer>1</answer>
    <option>3</option>
    <option>4</option>
    <option>5</option>
    <option>6</option>
  </question>
  <question>
    <text>Which planet is closest to the Sun?</text>
    <type>mcq</type>
    <points>3</points>
    <category>Science</category>
    <answer>0</answer>
    <option>Mercury</option>
    <option>Venus</option>
    <option>Earth</option>
    <option>Mars</option>
  </question>
</quiz>`;
  }

  function getSampleCSV(){
    return `question,optionA,optionB,optionC,optionD,answer,points,category,type
"What is 2 + 2?","3","4","5","6",1,3,Math,mcq
"Which planet is closest to the Sun?","Mercury","Venus","Earth","Mars",0,3,Science,mcq`;
  }

  function getSampleJSON(){
    return JSON.stringify({
      title: "Sample Quiz",
      description: "A sample quiz template",
      duration: 3600,
      totalMarks: 30,
      passingMarks: 15,
      questions: [
        {text:"What is 2 + 2?",type:"mcq",options:["3","4","5","6"],answer:1,points:3,category:"Math"},
        {text:"Which planet is closest to the Sun?",type:"mcq",options:["Mercury","Venus","Earth","Mars"],answer:0,points:3,category:"Science"}
      ]
    }, null, 2);
  }

  /* ═══ HELPERS ═══ */
  function escXml(s){ return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
  function escAttr(s){ return String(s||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;'); }

  /* ═══ PUBLIC API ═══ */
  return {
    parseXML, parseCSV, parseJSON,
    validateQuestions,
    exportAsXML, exportAsCSV, exportAsJSON,
    scoreQuiz, createTimer,
    getSampleXML, getSampleCSV, getSampleJSON,
  };
})();
