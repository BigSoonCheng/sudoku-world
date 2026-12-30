// Three landscape planes use different parallax amounts. No downloaded assets.
const oval = (ctx, x, y, rx, ry, color) => { ctx.fillStyle = color; ctx.beginPath(); ctx.ellipse(x,y,rx,ry,0,0,Math.PI*2); ctx.fill(); };
function hill(ctx, width, height, y, amplitude, phase, color) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(-10,height);
  for(let x=-10;x<=width+12;x+=8) ctx.lineTo(x,y + Math.sin(x/width*6+phase)*amplitude + Math.sin(x/width*12+phase)*amplitude*.22);
  ctx.lineTo(width+12,height);ctx.closePath();ctx.fill();
}
function cloud(ctx, x, y, s, alpha) {
  ctx.save();ctx.globalAlpha=alpha;
  oval(ctx,x,y,s*1.1,s*.25,'#fff');oval(ctx,x-s*.35,y-s*.13,s*.5,s*.35,'#fff');oval(ctx,x+s*.2,y-s*.19,s*.52,s*.42,'#fff');ctx.restore();
}
function tree(ctx, x, y, s, color) {
  ctx.strokeStyle='#a59a7b';ctx.lineWidth=s*.09;ctx.beginPath();ctx.moveTo(x,y);ctx.quadraticCurveTo(x-s*.1,y-s*.45,x+s*.08,y-s*.9);ctx.stroke();
  oval(ctx,x-s*.2,y-s*.75,s*.35,s*.4,color);oval(ctx,x+s*.18,y-s*.85,s*.43,s*.47,color);oval(ctx,x,y-s*1.08,s*.36,s*.34,color);
  oval(ctx,x-s*.08,y-s*1.16,s*.19,s*.12,'rgba(246,249,206,.25)');
}
export function drawPetLandscape(ctx, width, height, time, view = {}, foreground = false) {
  const shift = (view.focus || 0) * width, breeze = Math.sin(time*.7);
  if (!foreground) {
    const sky=ctx.createLinearGradient(0,0,0,height);sky.addColorStop(0,'#dceef4');sky.addColorStop(.56,'#f4f4df');sky.addColorStop(1,'#d8e8b5');
    ctx.fillStyle=sky;ctx.fillRect(0,0,width,height);
    const sun=ctx.createRadialGradient(width*.78,height*.19,1,width*.78,height*.19,height*.28);sun.addColorStop(0,'rgba(255,249,213,.9)');sun.addColorStop(1,'rgba(255,249,213,0)');ctx.fillStyle=sun;ctx.fillRect(0,0,width,height);
    for(let i=0;i<3;i++) cloud(ctx,((width*(.15+i*.36)+time*(1+i*.3))%(width+110))-35-shift*.02,height*(.15+i*.07),height*(.08+i*.015),.62);
    hill(ctx,width,height,height*.46,height*.045,1.6+shift*.001,'#b6cebf');
    hill(ctx,width,height,height*.54,height*.052,4.2+shift*.002,'#a4c4ad');
    const haze=ctx.createLinearGradient(0,height*.43,0,height*.67);haze.addColorStop(0,'rgba(244,247,224,.55)');haze.addColorStop(1,'rgba(244,247,224,0)');ctx.fillStyle=haze;ctx.fillRect(0,height*.43,width,height*.3);
    hill(ctx,width,height,height*.67,height*.04,1.1+shift*.003,'#b7d196');
    const meadow=ctx.createLinearGradient(0,height*.62,0,height);meadow.addColorStop(0,'rgba(200,219,160,0)');meadow.addColorStop(1,'#b8d68c');ctx.fillStyle=meadow;ctx.fillRect(0,height*.59,width,height*.41);
    ctx.fillStyle='rgba(238,230,187,.65)';ctx.beginPath();ctx.moveTo(width*.54-shift*.04,height*.59);ctx.bezierCurveTo(width*.25,height*.73,width*.65,height*.84,width*.36,height);ctx.lineTo(width*.61,height);ctx.bezierCurveTo(width*.8,height*.84,width*.4,height*.74,width*.57-shift*.04,height*.59);ctx.fill();
    tree(ctx,width*.08-shift*.11,height*.73,height*.24,'#8daf82');tree(ctx,width*.97-shift*.09,height*.69,height*.19,'#9dbc8e');
    for(let i=0;i<20;i++) {
      const z=((i*37)%100)/100,x=((i*83.7)%width)-shift*(.03+z*.1),y=height*(.65+z*.29);
      oval(ctx,x,y,1+z*2,.6+z,'rgba(93,133,77,.21)');
      if(i%3===0){ctx.fillStyle=i%2?'#fff7d8':'#e6eddb';ctx.beginPath();ctx.arc(x,y-2-z*3,1+z,0,Math.PI*2);ctx.fill();}
    }
  } else {
    // Foreground is confined to the edges, keeping food and the pet clickable.
    for(let i=0;i<18;i++) {
      const right=i>8,x=right?width-((i-9)*6+3):i*6+3,y=height+3,s=6+(i*11%13);
      ctx.strokeStyle=i%2?'rgba(99,144,79,.6)':'rgba(130,166,91,.62)';ctx.lineWidth=1.5;
      ctx.beginPath();ctx.moveTo(x,y);ctx.quadraticCurveTo(x+2+breeze*2,y-s*.6,x+(right?-3:3)+breeze*3,y-s);ctx.stroke();
    }
    oval(ctx,-5-shift*.15,height+3,height*.18,height*.075,'#8faf78');oval(ctx,width+8-shift*.12,height+8,height*.2,height*.08,'#9aba80');
  }
}
