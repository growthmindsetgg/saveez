// Minimal non-fragmented MP4: one H.264 video track and an optional AAC audio track, moov before mdat.
function u32(n){return [(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255];}
function u16(n){return [(n>>8)&255,n&255];}
function str(s){return [...s].map(c=>c.charCodeAt(0));}
function box(type,...parts){const body=parts.flat(Infinity);return [...u32(8+body.length),...str(type),...body];}
function full(type,ver,flags,...parts){return box(type,[ver,(flags>>16)&255,(flags>>8)&255,flags&255],...parts);}
function desc(tag,...parts){const body=parts.flat(Infinity);return [tag,body.length,...body];} // MPEG-4 descriptor (short length)
const MATRIX=[...u32(0x10000),...u32(0),...u32(0),...u32(0),...u32(0x10000),...u32(0),...u32(0),...u32(0),...u32(0x40000000)];
const CP={bt709:1,bt470bg:5,smpte170m:6,bt2020:9,smpte432:12}, CT={bt709:1,smpte170m:6,iec61966_2_1:13,linear:8,pq:16,hlg:18}, CM={rgb:0,bt709:1,bt470bg:5,smpte170m:6,bt2020_ncl:9};
function colrBox(cs){ if(!cs||!cs.matrix) return []; return box('colr',str('nclx'),u16(CP[cs.primaries]??2),u16(CT[cs.transfer]??2),u16(CM[cs.matrix]??2),[cs.fullRange?0x80:0]); }
const DINF=()=>box('dinf',full('dref',0,0,u32(1),full('url ',0,1)));
function stbl(sampleEntry,count,delta,samples,offsets,withStss){
  const parts=[full('stsd',0,0,u32(1),sampleEntry),full('stts',0,0,u32(1),u32(count),u32(delta))];
  if(withStss){const keys=samples.map((s,i)=>s.key?i+1:0).filter(Boolean); parts.push(full('stss',0,0,u32(keys.length),keys.map(u32)));}
  parts.push(full('stsc',0,0,u32(1),u32(1),u32(1),u32(1)),full('stsz',0,0,u32(0),u32(count),samples.map(s=>u32(s.data.length))),full('stco',0,0,u32(count),offsets.map(u32)));
  return box('stbl',...parts);
}
// audio: {sampleRate, channels, asc (Uint8Array AudioSpecificConfig), samples:[{data}], frameSize:1024, bitrate}
window.muxMp4=function({w,h,timescale,delta,samples,avcC,colorSpace,audio}){
  const n=samples.length, dur=n*delta, vMs=Math.round(dur*1000/timescale);
  const an=audio?audio.samples.length:0, aDur=an*(audio?audio.frameSize:0), aMs=audio?Math.round(aDur*1000/audio.sampleRate):0;
  const movMs=Math.max(vMs,aMs);
  // interleave by time: each sample is its own chunk
  const order=[]; samples.forEach((s,i)=>order.push({t:i*delta/timescale,v:true,i,s}));
  if(audio) audio.samples.forEach((s,i)=>order.push({t:i*audio.frameSize/audio.sampleRate,v:false,i,s}));
  order.sort((a,b)=>a.t-b.t||(a.v?-1:1));
  const build=(vOff,aOff)=>{
    const ftyp=box('ftyp',str('isom'),u32(512),str('isom'),str('iso2'),str('avc1'),str('mp41'));
    const mvhd=full('mvhd',0,0,u32(0),u32(0),u32(1000),u32(movMs),u32(0x10000),u16(0x100),u16(0),u32(0),u32(0),MATRIX,new Array(24).fill(0),u32(audio?3:2));
    const vtkhd=full('tkhd',0,3,u32(0),u32(0),u32(1),u32(0),u32(vMs),u32(0),u32(0),u16(0),u16(0),u16(0),u16(0),MATRIX,u32(w<<16),u32(h<<16));
    const avc1=box('avc1',[0,0,0,0,0,0],u16(1),u16(0),u16(0),u32(0),u32(0),u32(0),u16(w),u16(h),u32(0x480000),u32(0x480000),u32(0),u16(1),new Array(32).fill(0),u16(0x18),u16(0xffff),box('avcC',[...avcC]),colrBox(colorSpace));
    const vtrak=box('trak',vtkhd,box('mdia',full('mdhd',0,0,u32(0),u32(0),u32(timescale),u32(dur),u16(0x55c4),u16(0)),
      full('hdlr',0,0,u32(0),str('vide'),u32(0),u32(0),u32(0),str('VideoHandler'),[0]),
      box('minf',full('vmhd',0,1,u16(0),u16(0),u16(0),u16(0)),DINF(),stbl(avc1,n,delta,samples,vOff,true))));
    let atrak=[];
    if(audio){
      const esds=full('esds',0,0,desc(3,u16(2),[0],desc(4,[0x40,0x15],[0,0x18,0],u32(audio.bitrate),u32(audio.bitrate),desc(5,[...audio.asc])),desc(6,[2])));
      const mp4a=box('mp4a',[0,0,0,0,0,0],u16(1),u32(0),u32(0),u16(audio.channels),u16(16),u16(0),u16(0),u32(audio.sampleRate*65536>>>0),esds);
      const atkhd=full('tkhd',0,3,u32(0),u32(0),u32(2),u32(0),u32(aMs),u32(0),u32(0),u16(0),u16(1),u16(0x100),u16(0),MATRIX,u32(0),u32(0));
      atrak=box('trak',atkhd,box('mdia',full('mdhd',0,0,u32(0),u32(0),u32(audio.sampleRate),u32(aDur),u16(0x55c4),u16(0)),
        full('hdlr',0,0,u32(0),str('soun'),u32(0),u32(0),u32(0),str('SoundHandler'),[0]),
        box('minf',full('smhd',0,0,u16(0),u16(0)),DINF(),stbl(mp4a,an,audio.frameSize,audio.samples,aOff,false))));
    }
    const moov=box('moov',mvhd,vtrak,atrak);
    return {ftyp,moov};
  };
  let {ftyp,moov}=build(new Array(n).fill(0),new Array(an).fill(0));
  let off=ftyp.length+moov.length+8; const vOff=new Array(n), aOff=new Array(an);
  for(const o of order){ (o.v?vOff:aOff)[o.i]=off; off+=o.s.data.length; }
  ({ftyp,moov}=build(vOff,aOff));
  const mdatLen=off-(ftyp.length+moov.length);
  const out=new Uint8Array(ftyp.length+moov.length+mdatLen); let p=0;
  out.set(ftyp,p);p+=ftyp.length; out.set(moov,p);p+=moov.length; out.set(u32(mdatLen),p); out.set(str('mdat'),p+4); p+=8;
  for(const o of order){out.set(o.s.data,p);p+=o.s.data.length;}
  return out;
};
