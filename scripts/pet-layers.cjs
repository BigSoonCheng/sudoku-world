'use strict';
const sharp = require('sharp');
const clamp = x => Math.max(0,Math.min(1,x));
const smooth = (a,b,x) => {x=clamp((x-a)/(b-a));return x*x*(3-2*x);};
function segment(x,y,a,b) {
  const dx=b[0]-a[0],dy=b[1]-a[1], t=clamp(((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy||1));
  return {t,d:Math.hypot(x-a[0]-dx*t,y-a[1]-dy*t)};
}
function inside(x,y,poly) {
  let hit=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++) {
    const a=poly[i],b=poly[j];
    if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])hit=!hit;
  }
  return hit;
}
// Continuous skinning preserves the torso/neck/feathers. Only the lower limbs
// need separate occlusion layers so crossing paws do not stretch each other.
// Sockets overlap above the knees; no source head, wing or torso is cut apart.
async function makePetLayers(image, rig, crop) {
  const raw=await sharp(image).ensureAlpha().raw().toBuffer({resolveWithObject:true});
  const {width,height}=raw.info,tile=516;
  const order=rig.legs.length===4?[0,2,1,3]:[0,1];
  const specs=[...order.map(i=>({name:'leg-'+i,role:'leg',index:i})),{name:'body',role:'bodyMesh'}];
  const layers=specs.map(spec=>({...spec,data:Buffer.alloc(width*height*4)}));
  const byName=Object.fromEntries(layers.map(l=>[l.name,l]));
  const chains=[...(rig.tail?[rig.tail]:[]),...(rig.wings||[]),...(rig.arms||[])];
  for(let py=0;py<height;py++)for(let px=0;px<width;px++) {
    const offset=(py*width+px)*4,alpha=raw.data[offset+3];if(!alpha)continue;
    const x=(crop.x+(px+.5)/width*crop.width)*100,y=(crop.y+(py+.5)/height*crop.height)*100;
    let body=1,limb,mask=0,nearest;
    const protectedPart=chains.some(chain=> {
      if(chain.polygon)return inside(x,y,chain.polygon);
      const p=chain.points||[chain.base,chain.wrist,chain.tip];
      return Math.min(segment(x,y,p[0],p[1]).d,segment(x,y,p[1],p[2]).d)<(chain.radius||4);
    })||inside(x,y,rig.headShape);
    if(!protectedPart) {
      rig.legs.forEach((leg,i)=> {
        const d=Math.min(segment(x,y,leg.hip,leg.knee).d,segment(x,y,leg.knee,leg.foot).d),score=d/leg.radius;
        if(y>leg.knee[1]-5&&score<1.6&&(!nearest||score<nearest.score))nearest={i,score,leg};
      });
      if(nearest) {
        limb=byName['leg-'+nearest.i];
        mask=smooth(nearest.leg.knee[1]-5,nearest.leg.knee[1]-2.5,y);
        body=1-smooth(nearest.leg.knee[1]-2.4,nearest.leg.knee[1]-.8,y);
      }
    }
    for(const [layer,opacity] of [[byName.body,body],[limb,mask]]) {
      if(!layer||opacity<.001)continue;
      const out=layer.data;
      out[offset]=raw.data[offset];out[offset+1]=raw.data[offset+1];out[offset+2]=raw.data[offset+2];out[offset+3]=Math.round(alpha*opacity);
    }
  }
  const columns=3,rows=Math.ceil(layers.length/columns),atlasWidth=columns*tile,atlasHeight=rows*tile;
  const atlas=await sharp({create:{width:atlasWidth,height:atlasHeight,channels:4,background:'#00000000'}})
    .composite(layers.map((layer,i)=>({input:layer.data,raw:{width,height,channels:4},left:(i%columns)*tile+2,top:Math.floor(i/columns)*tile+2})))
    .webp({quality:90,alphaQuality:100,effort:4}).toBuffer();
  return {atlas,layers:layers.map((layer,i)=>({name:layer.name,role:layer.role,index:layer.index,
    tile:[((i%columns)*tile+2)/atlasWidth,(Math.floor(i/columns)*tile+2)/atlasHeight,width/atlasWidth,height/atlasHeight]}))};
}
module.exports={makePetLayers};
