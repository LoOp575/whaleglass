// Fixed tooltips for table headers — not clipped by table overflow
(function(){
  let tipEl=null;
  function show(icon){
    hide();
    const txt=icon.getAttribute('data-tip');
    if(!txt) return;
    tipEl=document.createElement('div');
    tipEl.textContent=txt;
    tipEl.style.cssText='position:fixed;z-index:99999;max-width:240px;background:#141814;border:1px solid #1E241E;border-radius:8px;padding:10px 12px;font-family:Inter,system-ui,sans-serif;font-size:12px;color:#8A928A;line-height:1.5;pointer-events:none;box-shadow:0 8px 28px rgba(0,0,0,.55)';
    document.body.appendChild(tipEl);
    const r=icon.getBoundingClientRect();
    let left=r.left+r.width/2-tipEl.offsetWidth/2;
    left=Math.max(8,Math.min(left,window.innerWidth-tipEl.offsetWidth-8));
    tipEl.style.left=left+'px';
    tipEl.style.top=(r.bottom+8)+'px';
  }
  function hide(){ if(tipEl){tipEl.remove();tipEl=null;} }
  document.addEventListener('mouseover',function(e){
    const ic=e.target.closest && e.target.closest('.tip'); if(ic) show(ic);
  });
  document.addEventListener('mouseout',function(e){
    if(e.target.closest && e.target.closest('.tip')) hide();
  });
  document.addEventListener('click',function(e){
    const ic=e.target.closest && e.target.closest('.tip');
    if(ic){ e.stopPropagation(); if(tipEl) hide(); else show(ic); }
    else hide();
  });
  window.addEventListener('scroll',hide,true);
  window.addEventListener('resize',hide);
})();
