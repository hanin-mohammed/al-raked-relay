/* Shared by the review page and the staged Relay release. No network services. */
(() => {
  'use strict';
  window.createRelayCountdown = function(config, hooks = {}) {
    const panel=document.getElementById('countdown');
    const music=new Audio();music.preload='none';music.volume=hooks.volume ?? .2;
    let active=null, generation=0, tickTimer=null, endTimer=null, fadeTimer=null, cleanupTimer=null;
    let busy=false, holding=false, started=0;
    const audioHistory=new Map();
    const historyKey=id=>'al-raked-seasonal-audio:'+id;
    const audioDue=event=>{
      if(!event?.audio)return false;
      let previous=audioHistory.get(event.id) || 0;
      try{previous=Math.max(previous,Number(localStorage.getItem(historyKey(event.id)))||0);}catch{}
      return !previous || Date.now()-previous >= (event.audioIntervalMs || 0);
    };
    const markAudio=event=>{
      const timestamp=Date.now();audioHistory.set(event.id,timestamp);
      try{localStorage.setItem(historyKey(event.id),String(timestamp));}catch{}
    };
    const clock=hooks.now || Date.now;
    const eligible=()=>config.events.filter(e=>Date.parse(e.target)>clock());
    const set=(id,value)=>{const n=document.getElementById(id);if(n.textContent!==value)n.textContent=value;};
    const notify=reason=>hooks.onFinish?.(reason);
    async function bounded(promise,ms){
      let timeout;
      try{return await Promise.race([promise,new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('Countdown media timeout')),ms);})]);}
      finally{clearTimeout(timeout);}
    }
    function clear(){clearTimeout(tickTimer);clearTimeout(endTimer);clearTimeout(fadeTimer);tickTimer=endTimer=fadeTimer=null;}
    function finish(reason='complete', report=true){
      const wasBusy=busy;++generation;clear();music.pause();music.currentTime=0;
      active=null;busy=false;holding=false;started=0;
      panel.classList.remove('is-visible','is-ending');panel.setAttribute('aria-hidden','true');
      clearTimeout(cleanupTimer);
      cleanupTimer=setTimeout(()=>{
        if(active||busy)return;
        for(const image of panel.querySelectorAll('#countdown-background, .countdown-cloud, .countdown-cloud-volume'))image.removeAttribute('src');
        music.removeAttribute('src');music.load();
      },350);
      if(report&&wasBusy)notify(reason);
    }
    function tick(){
      if(!active||document.hidden)return;
      const seconds=Math.max(0,Math.ceil((Date.parse(active.target)-clock())/1000));
      if(!seconds){finish('expired');return;}
      const values={days:Math.floor(seconds/86400),hours:Math.floor(seconds%86400/3600),minutes:Math.floor(seconds%3600/60),seconds:seconds%60};
      for(const [key,value] of Object.entries(values)){
        const node=panel.querySelector(`[data-unit="${key}"]`),next=String(value).padStart(2,'0');
        if(node.dataset.digits!==String(next.length))node.dataset.digits=String(next.length);
        if(node.textContent!==next)node.textContent=next;
      }
      tickTimer=setTimeout(tick,1000-Date.now()%1000);
    }
    async function show(id,{playAudio=true,hold=true,forceAudio=false}={}){
      if(busy||hooks.canStart?.()===false)return false;
      if(active)finish('replace',false);
      clearTimeout(cleanupTimer);
      const event=eligible().find(e=>e.id===id);if(!event)return false;
      busy=true;const stamp=++generation;
      const image=new Image();image.src=event.background;
      try{await bounded(image.decode(),5000);}catch{finish('image-error');return false;}
      if(stamp!==generation)return false;
      const old=document.getElementById('countdown-background');image.id=old.id;image.className=old.className;image.alt='';old.replaceWith(image);
      const cloudNodes=[...panel.querySelectorAll('.countdown-cloud')];
      const volume=panel.querySelector('.countdown-cloud-volume');
      for(const n of cloudNodes)n.src=event.clouds;volume.src=event.volume;
      await Promise.all([...cloudNodes,volume].map(async n=>{try{await bounded(n.decode(),3000);n.style.visibility='';}catch{n.style.visibility='hidden';}}));
      if(stamp!==generation)return false;
      if(hooks.canStart?.()===false){finish('busy');return false;}
      set('countdown-heading',event.heading);set('countdown-arabic',event.arabic);
      set('countdown-date',event.date);set('countdown-date-arabic',event.dateArabic);
      const playMusic=Boolean(event.audio&&playAudio&&(forceAudio||audioDue(event)));
      panel.dataset.event=id;active=event;holding=Boolean(playMusic&&hold);
      if(playMusic){
        if(music.getAttribute('src')!==event.audio)music.src=event.audio;
        music.currentTime=0;
        try{await bounded(music.play(),5000);}catch(error){finish('audio-blocked');hooks.onError?.(error);return false;}
        if(stamp!==generation){music.pause();return false;}
        if(!forceAudio)markAudio(event);
      }
      started=performance.now();panel.setAttribute('aria-hidden','false');panel.classList.add('is-visible');tick();
      hooks.onStart?.(event);
      if(hold){
        const duration=playMusic?(event.durationMs || config.displayMs):config.displayMs;
        fadeTimer=setTimeout(()=>panel.classList.add('is-ending'),Math.max(0,duration-300));
        endTimer=setTimeout(()=>finish('complete'),duration);
      }else{busy=false;}
      return true;
    }
    music.addEventListener('error',()=>{if(busy)finish('audio-error');});
    music.addEventListener('ended',()=>{if(busy&&holding)finish('complete');});
    document.addEventListener('visibilitychange',()=>{
      clearTimeout(tickTimer);
      if(document.hidden){if(busy)finish('hidden');}
      else if(active)tick();
    });
    return {
      show, eligible, cancel:finish,
      audioDue:id=>audioDue(config.events.find(event=>event.id===id)),
      get blocksReady(){return holding&&busy;},get busy(){return busy;},
      get activeId(){return active?.id || null;},
      get elapsedMs(){return started?performance.now()-started:0;},
      get audio(){return music;}
    };
  };
})();
