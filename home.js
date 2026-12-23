// Pressing a line of the call shows the answer it became
const all=[...document.querySelectorAll('#live [data-k]')],pick=k=>all.forEach(e=>{e.classList.toggle('on',e.dataset.k==k);if(e.tagName=='BUTTON')e.setAttribute('aria-pressed',e.dataset.k==k)});
all.filter(e=>e.tagName=='BUTTON').forEach(b=>b.addEventListener('click',()=>pick(b.dataset.k)));pick('amount');
