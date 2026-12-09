// 粉瘤(表皮囊腫)生成過程 3D 圖解
// 皮膚方塊 = 參數化模型:每個階段只是一組參數,滑桿在階段之間連續插值。
// 切面(正面)以程式化 shader 即時繪製各組織,頂面隨隆起位移,毛髮為真 3D。
import * as THREE from 'three';
import { OrbitControls } from './vendor/controls/OrbitControls.js';

/* ------------------------------------------------------------------ *
 *  1. 階段資料與參數
 * ------------------------------------------------------------------ */
const TOPY = 1.5;          // 皮膚表面基準高度
const BD = 0.9;            // 方塊深度 (z: -BD .. 0), 切面在 z = 0

const STAGES = [
  { name: '階段一:正常皮膚', desc: '健康皮膚結構,毛孔與皮脂正常代謝排出' },
  { name: '階段二:毛孔阻塞與細胞內捲', desc: '毛囊漏斗部阻塞,表皮細胞異常向內增生陷入真皮層' },
  { name: '階段三:囊壁形成與角質堆積', desc: '陷入的表皮細胞形成封閉囊壁,脫落角質開始在內部堆積' },
  { name: '階段四:囊腫擴大與表面隆起', desc: '角質不斷增多,囊腫體積擴大擠壓真皮,表面開始隆起' },
  { name: '階段五:成熟粉瘤', desc: '囊腫完全成熟,內部充滿濃稠角質,囊壁完整,明顯隆起' },
];

// 每個參數 5 個關鍵格(對應 5 個階段)
const KEY = {
  R:        [0.0,   0.075, 0.19,  0.32,  0.45 ],   // 囊腫半徑
  Cy:       [0.80,  0.76,  0.86,  0.80,  0.74 ],   // 囊腫中心高度
  Off:      [0.0,   0.09,  0.0,   0.0,   0.0  ],   // 囊袋相對毛囊的側偏
  Slant:    [1.0,   1.0,   0.35,  0.0,   0.0  ],   // 毛囊傾斜程度
  WTop:     [0.075, 0.085, 0.014, 0.026, 0.036],   // 開口(漏斗口)半寬
  WMid:     [0.040, 0.050, 0.030, 0.050, 0.070],   // 頸部半寬
  Wall:     [0.020, 0.030, 0.026, 0.022, 0.020],   // 囊壁/毛囊鞘厚度
  Yb:       [0.55,  0.56,  0.86,  0.80,  0.74 ],   // 毛囊管底端高度
  BulbR:    [0.075, 0.070, 0.0,   0.0,   0.0  ],   // 毛球半徑
  Bump:     [0.0,   0.0,   0.015, 0.09,  0.20 ],   // 表面隆起高度
  Push:     [0.0,   0.0,   0.01,  0.06,  0.12 ],   // 擠壓下方脂肪層
  Hair:     [1.0,   1.0,   0.0,   0.0,   0.0  ],   // 毛髮 / 毛球存在程度
  Ker:      [0.0,   0.45,  0.65,  1.0,   1.0  ],   // 角質堆積程度
  Plug:     [0.0,   1.0,   0.0,   0.0,   0.0  ],   // 漏斗部角栓
  Gland:    [1.0,   0.85,  0.0,   0.0,   0.0  ],   // 皮脂腺
  PoreDepth:[0.0,   0.0,   0.012, 0.045, 0.055],   // 黑色開口深度
};
const PORE_COL = [
  [0.62, 0.40, 0.45], [0.95, 0.90, 0.74], [0.20, 0.14, 0.12], [0.10, 0.07, 0.06], [0.10, 0.07, 0.06],
];

const lerp = (a, b, t) => a + (b - a) * t;
const ease = (f) => f * f * (3 - 2 * f);

function paramsAt(t) {
  t = Math.min(4, Math.max(0, t));
  const i = Math.min(3, Math.floor(t));
  const f = ease(t - i);
  const P = {};
  for (const k in KEY) P[k] = lerp(KEY[k][i], KEY[k][i + 1], f);
  P.PoreCol = [0, 1, 2].map((c) => lerp(PORE_COL[i][c], PORE_COL[i + 1][c], f));
  P.Sigma = 0.25 + 0.8 * P.R;
  P.HairBot = lerp(TOPY + 0.05, P.Yb, P.Hair);
  return P;
}

// 與 shader 對應的幾何函式(給標註錨點用)
const xN = (y, slant) => -slant * 0.24 * Math.pow(Math.min(1, Math.max(0, (TOPY - y) / 0.95)), 1.6);
const topY = (x, P) => TOPY + P.Bump * Math.exp(-(x * x) / (P.Sigma * P.Sigma));
const cystC = (P) => [xN(P.Cy, P.Slant) + P.Off, P.Cy];

/* ------------------------------------------------------------------ *
 *  2. Shader
 * ------------------------------------------------------------------ */
const COMMON = /* glsl */`
precision highp float;
#define TOPY 1.5
#define BD 0.9
uniform float uCx, uR, uCy, uOff, uSlant, uWTop, uWMid, uWall, uYb, uBulbR, uBump, uSigma, uPush,
              uHair, uHairBot, uKer, uPlug, uGland, uPoreDepth;
uniform vec3 uPoreCol;

float hash21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
vec2 hash22(vec2 p){ float n=hash21(p); return vec2(n, hash21(p+n+17.3)); }
float vnoise(vec2 p){
  vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  float a=hash21(i), b=hash21(i+vec2(1.,0.)), c=hash21(i+vec2(0.,1.)), d=hash21(i+vec2(1.,1.));
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
float fbm(vec2 p){ float s=0., a=.5; for(int i=0;i<5;i++){ s+=a*vnoise(p); p=p*2.03+vec2(7.1,3.7); a*=.5; } return s; }
vec3 voro(vec2 p){
  vec2 ip=floor(p), fp=fract(p); float f1=8., f2=8., id=0.;
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){
    vec2 g=vec2(float(i),float(j)); vec2 o=hash22(ip+g); vec2 r=g+o*.85+.075-fp; float d=dot(r,r);
    if(d<f1){ f2=f1; f1=d; id=hash21(ip+g); } else if(d<f2){ f2=d; }
  }
  return vec3(sqrt(f1), sqrt(f2)-sqrt(f1), id);
}
float smin(float a,float b,float k){ float h=max(k-abs(a-b),0.)/k; return min(a,b)-h*h*k*.25; }

float topH(vec2 xz){
  vec2 q=xz-vec2(uCx,0.);
  return TOPY + uBump*exp(-dot(q,q)/(uSigma*uSigma)) + 0.006*(vnoise(xz*9.)-.5);
}
float fatB(vec2 xz){
  vec2 q=xz-vec2(uCx,0.);
  return 0.40 + 0.022*sin(xz.x*6.+1.) + 0.02*(vnoise(xz*5.)-.5) - uPush*exp(-dot(q,q)/(0.55*0.55));
}
`;

const VERT = COMMON + /* glsl */`
attribute float aFace;
varying vec3 vPos; varying vec3 vN; varying float vFace;
void main(){
  vec3 p=position; float f=aFace;
  float v=(f<0.5)?1.0:((f>4.5)?0.0:p.y);
  vec3 w=vec3(p.x, v*topH(p.xz), p.z);
  vec3 n;
  if(f<0.5){
    vec2 q=p.xz-vec2(uCx,0.); float s2=uSigma*uSigma; float g=exp(-dot(q,q)/s2);
    vec2 dH=uBump*g*(-2.0*q/s2);
    n=normalize(vec3(-dH.x,1.0,-dH.y));
  } else if(f<1.5) n=vec3(0.,0.,1.);
  else if(f<2.5) n=vec3(0.,0.,-1.);
  else if(f<3.5) n=vec3(-1.,0.,0.);
  else if(f<4.5) n=vec3(1.,0.,0.);
  else n=vec3(0.,-1.,0.);
  vPos=w; vN=n; vFace=f;
  gl_Position=projectionMatrix*modelViewMatrix*vec4(w,1.0);
}
`;

const FRAG = COMMON + /* glsl */`
varying vec3 vPos; varying vec3 vN; varying float vFace;

float xN(float y){ float s=clamp((TOPY-y)/0.95,0.,1.); return uCx-uSlant*0.24*pow(s,1.6); }
float lumW(float y){ float s=clamp((TOPY-y)/0.95,0.,1.); return mix(uWTop,uWMid,smoothstep(0.0,0.45,s)); }
vec2 cystC(){ return vec2(xN(uCy)+uOff, uCy); }

// 管腔(毛囊管 + 囊袋)的有號距離:<0 為腔內
float cavity(vec2 p){
  float dT=max(abs(p.x-xN(p.y))-lumW(p.y), uYb-p.y);
  float dC=length(p-cystC())-uR;
  float dB=length(p-vec2(xN(uYb),uYb))-uBulbR;
  return smin(smin(dT,dC,0.05),dB,0.03);
}

float glandD(vec2 p){
  float g=uGland; vec2 b=vec2(xN(0.93),0.93);
  float d1=length(p-(b+vec2(0.13,0.00)))-0.060*g;
  float d2=length(p-(b+vec2(0.185,-0.07)))-0.048*g;
  float d3=length(p-(b+vec2(0.10,-0.085)))-0.042*g;
  float d4=length(p-(b+vec2(0.20,0.05)))-0.038*g;
  float duct=max(abs(p.y-(b.y-0.01-(p.x-b.x)*0.1))-0.012*g, max(b.x+0.02-p.x, p.x-(b.x+0.13)));
  return smin(smin(smin(d1,d2,0.03),smin(d3,d4,0.03),0.03),duct,0.02);
}

float hairD(vec2 p){
  float s=clamp((TOPY-p.y)/(TOPY-uYb),0.,1.);
  float hw=mix(0.016,0.040,s*s);
  float xn=xN(p.y);
  float d=max(abs(p.x-xn)-hw, uHairBot-p.y);
  float db=length(p-vec2(xN(uYb),uYb+0.012))-0.062*uHair;
  return min(d,db);
}

vec3 keratin(vec2 p, vec2 c, float dd){
  vec2 q=p-c; float r=length(q); float a=atan(q.y,q.x);
  float w=fbm(p*7.0)*0.18 + 0.06*sin(a*3.0+r*10.0);
  float rings=0.5+0.5*sin((r+w)*38.0 + a*2.0);
  vec3 base=mix(vec3(0.86,0.76,0.55), vec3(0.98,0.94,0.82), rings);
  float fl=smoothstep(0.55,0.8,fbm(p*14.+3.));
  base=mix(base, vec3(1.0,0.98,0.92), fl*0.35);
  base*=mix(0.70,1.06, smoothstep(0.0,-0.14,dd));
  return base;
}

// 三層組織:表皮 / 真皮 / 皮下脂肪 / 筋膜。pw 為 3D 位置,q 為該面的 2D 貼圖座標
vec3 skinLayers(vec3 pw, vec2 q){
  float yT=topH(pw.xz);
  float yE=yT-0.085-0.018*(0.5+0.5*sin(q.x*30.0+vnoise(q.xx*6.)*3.0));
  float yF=fatB(pw.xz);
  float y=q.y;

  float coll=fbm(vec2(q.x*2.2,q.y*9.0)+3.0);
  vec3 derm=mix(vec3(0.945,0.69,0.66), vec3(0.975,0.77,0.73), coll);
  float ln=abs(fbm(q*vec2(2.5,2.0)+11.)-0.5);
  derm*=1.0-0.11*(1.0-smoothstep(0.0,0.012,ln));

  float e=clamp((y-yE)/max(yT-yE,0.01),0.,1.);
  vec3 epi=mix(vec3(0.83,0.50,0.55), vec3(0.93,0.67,0.67), e);
  epi*=0.95+0.1*vnoise(q*vec2(40.,60.));
  epi=mix(epi, vec3(0.97,0.84,0.78), smoothstep(yT-0.016,yT-0.008,y));

  vec3 vr=voro(q*7.0+vec2(1.3,2.7));
  vec3 fat=mix(vec3(0.985,0.85,0.44), vec3(0.93,0.73,0.27), smoothstep(0.0,0.5,vr.x));
  fat=mix(fat, vec3(0.80,0.58,0.20), 1.0-smoothstep(0.0,0.07,vr.y));
  fat+=0.12*smoothstep(0.30,0.05,length(vec2(vr.x,0.0)-0.0))*vr.z*0.0;
  fat=mix(fat, vec3(1.0,0.94,0.68), smoothstep(0.26,0.06,vr.x)*0.35);

  vec3 fascia=mix(vec3(0.86,0.52,0.53), vec3(0.93,0.62,0.60), vnoise(q*vec2(8.,30.)));

  vec3 col=derm;
  col=mix(col, epi, smoothstep(yE-0.004,yE+0.004,y));
  col*=1.0-0.14*exp(-pow((y-yE)/0.007,2.0));
  col=mix(col, fat, smoothstep(yF+0.008,yF-0.008,y));
  col=mix(col, fascia, smoothstep(0.145,0.125,y));
  return col;
}

vec3 cutExtras(vec3 col, vec2 p, float yT){
  // 皮脂腺
  if(uGland>0.01){
    float gl=glandD(p);
    float gm=smoothstep(0.004,-0.004,gl);
    vec3 gc=mix(vec3(0.94,0.80,0.45), vec3(0.99,0.91,0.64), vnoise(p*55.));
    gc*=0.92+0.1*smoothstep(-0.03,0.0,gl);
    col=mix(col, gc, gm);
    col=mix(col, vec3(0.74,0.55,0.26), smoothstep(0.006,0.0,abs(gl))*0.7);
  }

  float d=cavity(p);
  float lum=smoothstep(0.003,-0.003,d);
  float wall=smoothstep(uWall+0.003,uWall-0.003,d)*(1.-lum);

  // 周圍組織被囊壁輕微壓縮的暗暈
  col*=1.0-0.10*smoothstep(0.10,0.0,d-uWall);

  // 囊壁(表皮細胞)
  vec2 cc=cystC();
  float ang=atan(p.y-cc.y,p.x-cc.x);
  float u=(p.y>cc.y+uR*0.6) ? p.y*40.0 : ang*max(uR,0.08)*40.0;
  vec2 cell=vec2(fract(u)-0.5, clamp(d/uWall,0.,1.)-0.5);
  float nuc=smoothstep(0.30,0.16,length(cell*vec2(1.0,0.9)));
  vec3 wc=vec3(0.90,0.58,0.65);
  wc=mix(wc, vec3(0.74,0.40,0.54), nuc*0.8);
  wc=mix(wc, vec3(0.66,0.34,0.46), smoothstep(0.006,0.0,d));
  wc=mix(wc, vec3(0.78,0.46,0.58), smoothstep(uWall-0.006,uWall,d)*0.8);
  col=mix(col, wc, wall);

  // 管腔內容物
  vec3 lc=vec3(0.80,0.58,0.64);
  lc*=mix(0.82,1.0,smoothstep(0.0,-0.03,d));
  vec3 kc=keratin(p,cc,d);
  float km=smoothstep(0.0,0.15, uKer*1.35 + (fbm(p*4.0+2.0)-0.5)*0.9 - 0.35 - d*2.0)*smoothstep(0.0,0.1,uKer);
  lc=mix(lc,kc,km);
  float pm=uPlug*smoothstep(1.10,1.20,p.y);
  vec3 plugc=mix(vec3(0.96,0.92,0.78),vec3(0.88,0.80,0.62),vnoise(p*vec2(60.,12.)));
  lc=mix(lc,plugc,pm);
  float pd=smoothstep(yT-uPoreDepth, yT-uPoreDepth*0.4, p.y)*step(0.001,uPoreDepth);
  lc=mix(lc,uPoreCol,pd);
  col=mix(col, lc, lum);

  // 毛髮(2D 切面)
  if(uHair>0.01){
    float hd=hairD(p);
    float hm=smoothstep(0.003,-0.003,hd);
    float t=(p.x-xN(p.y))/max(mix(0.016,0.040,pow(clamp((TOPY-p.y)/(TOPY-uYb),0.,1.),2.0)),0.01);
    vec3 hc=mix(vec3(0.30,0.18,0.10), vec3(0.58,0.38,0.22), smoothstep(0.7,-0.5,t));
    hc*=0.9+0.2*vnoise(vec2(p.y*80.,t*3.0));
    col=mix(col,hc,hm*uHair);
  }
  return col;
}

vec3 topColor(vec3 pw, float yT){
  vec2 q=pw.xz;
  vec3 v=voro(q*24.0+vec2(3.,7.));
  vec3 base=mix(vec3(0.93,0.74,0.69), vec3(0.955,0.80,0.74), fbm(q*6.));
  base*=1.0-0.14*(1.0-smoothstep(0.0,0.09,v.y));
  base*=0.96+0.08*vnoise(q*90.);
  float pd=length(vec2(pw.x-uCx,pw.z));
  float wr=max(uWTop,0.002);
  base*=1.0-0.18*smoothstep(wr+0.035,wr,pd);
  base=mix(base,uPoreCol,smoothstep(wr+0.006,wr-0.004,pd));
  return base;
}

void main(){
  vec3 pw=vPos; float f=vFace; vec3 N=normalize(vN);
  float yT=topH(pw.xz);
  vec3 col;
  if(f<0.5){
    col=topColor(pw,yT);
  } else if(f<5.5){
    vec2 q=(f<2.5)?pw.xy:vec2(pw.z+(f>3.5?3.0:0.0),pw.y);
    col=skinLayers(pw,q);
    if(f>0.5&&f<1.5) col=cutExtras(col,pw.xy,yT);
  } else {
    col=vec3(0.85,0.55,0.55);
  }

  vec3 L=normalize(vec3(-0.45,0.75,0.55));
  float dif=max(dot(N,L),0.0);
  float sh=0.72+0.40*dif;
  vec3 V=vec3(0.0,0.35,1.0);
  float sp=pow(max(dot(normalize(L+normalize(V)),N),0.0),40.0);
  col*=sh;
  if(f<0.5) col+=0.10*sp;

  // 邊緣高光
  vec3 dd=vec3(1.0-abs(pw.x), min(-pw.z,pw.z+BD), min(pw.y,yT-pw.y));
  float m1=min(dd.x,min(dd.y,dd.z)); float m3=max(dd.x,max(dd.y,dd.z));
  float m2=dd.x+dd.y+dd.z-m1-m3;
  col=mix(col, vec3(1.0,0.96,0.90), 0.38*(1.0-smoothstep(0.004,0.018,m2)));
  col*=1.0-0.10*smoothstep(0.03,0.0,m2)*0.0;

  gl_FragColor=vec4(col,1.0);
}
`;

/* ------------------------------------------------------------------ *
 *  3. 場景
 * ------------------------------------------------------------------ */
const canvas = document.getElementById('gl');
const errBox = document.getElementById('err');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 100);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 2.5;
controls.maxDistance = 30;
controls.maxPolarAngle = Math.PI * 0.62;

scene.add(new THREE.HemisphereLight(0xfff4e6, 0xd9b8a0, 1.1));
const key = new THREE.DirectionalLight(0xffffff, 1.6);
key.position.set(-2, 4, 3);
scene.add(key);

function buildGeometry() {
  const pos = [], face = [], idx = [];
  const grid = (nx, nv, fn, f) => {
    const base = pos.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nx; i++) {
      pos.push(...fn(i / nx, j / nv)); face.push(f);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nx; i++) {
      const a = base + j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  };
  grid(400, 160, (u, v) => [-1 + 2 * u, 0, -BD + BD * v], 0);   // 頂面
  grid(400, 1, (u, v) => [-1 + 2 * u, v, 0], 1);               // 切面(前)
  grid(100, 1, (u, v) => [-1 + 2 * u, v, -BD], 2);             // 後
  grid(60, 1, (u, v) => [-1, v, -BD + BD * u], 3);             // 左
  grid(60, 1, (u, v) => [1, v, -BD + BD * u], 4);              // 右
  grid(2, 2, (u, v) => [-1 + 2 * u, 0, -BD + BD * v], 5);      // 底
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aFace', new THREE.Float32BufferAttribute(face, 1));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1, -0.4), 3);
  return g;
}
const GEOM = buildGeometry();

function makeUniforms() {
  const u = {};
  ['uCx', 'uR', 'uCy', 'uOff', 'uSlant', 'uWTop', 'uWMid', 'uWall', 'uYb', 'uBulbR', 'uBump', 'uSigma', 'uPush',
    'uHair', 'uHairBot', 'uKer', 'uPlug', 'uGland', 'uPoreDepth'].forEach((k) => (u[k] = { value: 0 }));
  u.uPoreCol = { value: new THREE.Color() };
  u.uCx.value = 0;
  return u;
}

function taperedTube(points, r0, r1, segs = 28, radial = 8) {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(segs, false);
  const verts = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs, c = curve.getPoint(t), r = lerp(r0, r1, Math.pow(t, 0.8));
    for (let j = 0; j < radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const n = frames.normals[i].clone().multiplyScalar(Math.cos(a)).add(frames.binormals[i].clone().multiplyScalar(Math.sin(a)));
      verts.push(c.x + n.x * r, c.y + n.y * r, c.z + n.z * r);
    }
  }
  for (let i = 0; i < segs; i++) for (let j = 0; j < radial; j++) {
    const a = i * radial + j, b = i * radial + (j + 1) % radial, c = a + radial, d = b + radial;
    idx.push(a, c, b, b, c, d);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const hairMat = new THREE.MeshStandardMaterial({ color: 0x5b3a22, roughness: 0.4, metalness: 0.0 });
function makeHair(base, pts, r0, r1) {
  const grp = new THREE.Group();
  grp.position.set(...base);
  grp.add(new THREE.Mesh(taperedTube(pts.map((p) => new THREE.Vector3(...p)), r0, r1), hairMat));
  return grp;
}

class Block {
  constructor() {
    this.group = new THREE.Group();
    this.mat = new THREE.ShaderMaterial({ uniforms: makeUniforms(), vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(GEOM, this.mat);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
    this.hairs = [
      makeHair([0, TOPY - 0.03, -0.015], [[0, 0, 0], [0.05, 0.27, -0.005], [0.16, 0.53, -0.015], [0.32, 0.74, -0.025]], 0.016, 0.003),
      makeHair([-0.62, TOPY - 0.02, -0.3], [[0, 0, 0], [-0.04, 0.2, 0], [-0.13, 0.36, 0.02], [-0.26, 0.46, 0.03]], 0.012, 0.0025),
      makeHair([0.55, TOPY - 0.02, -0.38], [[0, 0, 0], [0.05, 0.18, 0], [0.12, 0.33, -0.02], [0.2, 0.46, -0.04]], 0.012, 0.0025),
    ];
    this.hairs.forEach((h) => this.group.add(h));
    this.P = paramsAt(0);
    this.setT(0);
  }
  setT(t) {
    const P = (this.P = paramsAt(t));
    const U = this.mat.uniforms;
    for (const k in KEY) { const n = 'u' + k; if (U[n]) U[n].value = P[k]; }
    U.uSigma.value = P.Sigma; U.uHairBot.value = P.HairBot;
    U.uPoreCol.value.setRGB(...P.PoreCol);
    const s = Math.max(P.Hair, 1e-4);
    this.hairs.forEach((h, i) => {
      h.visible = P.Hair > 0.02;
      h.scale.setScalar(s);
      h.position.y = (i === 0 ? TOPY - 0.03 : TOPY - 0.02) + (i === 0 ? 0 : 0);
    });
  }
}
const blocks = Array.from({ length: 5 }, () => new Block());
blocks.forEach((b) => scene.add(b.group));

// 地面柔影
{
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(128, 128, 10, 128, 128, 126);
  gr.addColorStop(0, 'rgba(90,60,30,.42)'); gr.addColorStop(1, 'rgba(90,60,30,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c);
  blocks.forEach((b) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 2.6), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.position.set(0, -0.012, -BD / 2);
    b.group.add(m);
  });
}

/* ------------------------------------------------------------------ *
 *  4. 標註
 * ------------------------------------------------------------------ */
const labelsEl = document.getElementById('labels');
const linesEl = document.getElementById('lines');
const NS = 'http://www.w3.org/2000/svg';

// 每個階段的標註: [文字, 錨點(P)=>[x,y], 螢幕偏移 [dx,dy], 副標]
const LABELS = [
  [ // 階段一
    ['毛囊', (P) => [xN(P.Yb, P.Slant), P.Yb - 0.03], [-90, 70]],
    ['皮脂腺', (P) => [xN(0.93, P.Slant) + 0.13, 0.93], [90, 80]],
  ],
  [ // 階段二
    ['毛孔阻塞', (P) => [xN(1.3, P.Slant), 1.3], [-120, -55]],
    ['表皮細胞向下凹陷', (P) => { const c = cystC(P); return [c[0] - P.R, c[1] - 0.02]; }, [-70, 85]],
    ['早期囊壁雛形', (P) => { const c = cystC(P); return [c[0] + P.R * 0.7, c[1] - P.R * 0.7]; }, [90, 85]],
  ],
  [ // 階段三
    ['微小中央開口', (P) => [0, topY(0, P)], [0, -52]],
    ['囊壁形成', (P) => { const c = cystC(P); return [c[0] - P.R * 0.7, c[1] - P.R * 0.7]; }, [-80, 85]],
    ['角質與皮脂初步堆積', (P) => { const c = cystC(P); return [c[0] + P.R * 0.4, c[1] - P.R * 0.3]; }, [100, 85]],
  ],
  [ // 階段四
    ['表面開始隆起', (P) => [-0.3, topY(-0.3, P)], [-95, -42]],
    ['黑色小孔', (P) => [0, topY(0, P)], [80, -48], '(開口)'],
    ['囊腫持續擴大', (P) => { const c = cystC(P); return [c[0] - 0.05, c[1] - P.R * 0.5]; }, [-80, 105]],
    ['囊壁', (P) => { const c = cystC(P); return [c[0] + P.R * 0.77, c[1] - P.R * 0.64]; }, [85, 100], '(表皮細胞)'],
  ],
  [ // 階段五
    ['明顯隆起', (P) => [-0.34, topY(-0.34, P)], [-95, -42]],
    ['黑色小孔', (P) => [0, topY(0, P)], [80, -48], '(粉瘤開口)'],
    ['成熟囊腫', (P) => { const c = cystC(P); return [c[0] - 0.05, c[1] - P.R * 0.5]; }, [-85, 105], '(富含角質與皮脂)'],
    ['完整囊壁', (P) => { const c = cystC(P); return [c[0] + P.R * 0.77, c[1] - P.R * 0.64]; }, [85, 100], '(表皮細胞)'],
  ],
];

function mkDiv(cls, html) {
  const d = document.createElement('div'); d.className = 'lab ' + cls; d.innerHTML = html; labelsEl.appendChild(d); return d;
}
function mkLine() {
  const g = document.createElementNS(NS, 'g');
  const l = document.createElementNS(NS, 'line'); l.setAttribute('stroke', '#4a3a2e'); l.setAttribute('stroke-width', '1.4');
  const c = document.createElementNS(NS, 'circle'); c.setAttribute('r', '2.8'); c.setAttribute('fill', '#4a3a2e');
  g.append(l, c); linesEl.appendChild(g); return { g, l, c };
}
const stageLabels = LABELS.map((arr, si) => arr.map(([text, fn, off, sub]) => ({
  si, fn, off, el: mkDiv('', text + (sub ? `<small>${sub}</small>` : '')), ln: mkLine(),
})));
const layerLabels = ['表皮', '真皮', '皮下組織'].map((t) => ({ el: mkDiv('layer', t), br: (() => { const p = document.createElementNS(NS, 'path'); p.setAttribute('stroke', '#4a3a2e'); p.setAttribute('stroke-width', '1.4'); p.setAttribute('fill', 'none'); linesEl.appendChild(p); return p; })() }));
const overviewLabels = STAGES.map((s) => mkDiv('title', s.name.replace(':', ':<br>')));

const v3 = new THREE.Vector3();
function project(x, y, z, obj) {
  v3.set(x, y, z); if (obj) v3.add(obj.position);
  v3.project(camera);
  return [(v3.x * 0.5 + 0.5) * innerWidth, (-v3.y * 0.5 + 0.5) * innerHeight, v3.z];
}

/* ------------------------------------------------------------------ *
 *  5. 狀態、UI、動畫
 * ------------------------------------------------------------------ */
const state = { t: 0, mode: 'single', playing: false, tags: true, tweenFrom: 0, tweenTo: 0, tweenT0: -1, pause: 0 };
const camGoal = { pos: new THREE.Vector3(), tgt: new THREE.Vector3(), t0: -1, fromPos: new THREE.Vector3(), fromTgt: new THREE.Vector3() };
const SPACING = 2.75;

function camTarget(mode) {
  const aspect = innerWidth / innerHeight;
  if (mode === 'single') {
    const dist = 6.9 * Math.max(1, 1.6 / aspect);
    const tgt = new THREE.Vector3(0, 0.98, -0.3);
    return { tgt, pos: new THREE.Vector3(0.22, 0.26, 1).normalize().multiplyScalar(dist).add(tgt) };
  }
  const span = SPACING * 4 + 2.6;
  const dist = Math.max(9, (span / 2) / (Math.tan((camera.fov * Math.PI) / 360) * aspect)) * 1.04;
  const tgt = new THREE.Vector3(0, 0.75, -0.4);
  return { tgt, pos: new THREE.Vector3(0, 0.34, 1).normalize().multiplyScalar(dist).add(tgt) };
}
function goCamera(mode, instant) {
  const g = camTarget(mode);
  if (instant) { camera.position.copy(g.pos); controls.target.copy(g.tgt); camGoal.t0 = -1; return; }
  camGoal.fromPos.copy(camera.position); camGoal.fromTgt.copy(controls.target);
  camGoal.pos.copy(g.pos); camGoal.tgt.copy(g.tgt); camGoal.t0 = performance.now();
}

function setMode(m, instant) {
  state.mode = m;
  document.getElementById('mode').classList.toggle('on', m === 'overview');
  document.getElementById('stageCard').style.visibility = m === 'overview' ? 'hidden' : 'visible';
  document.getElementById('mode').textContent = m === 'overview' ? '回到單一階段' : '五階段總覽';
  blocks.forEach((b, i) => {
    if (m === 'single') { b.group.visible = i === 0; b.group.position.set(0, 0, 0); }
    else { b.group.visible = true; b.group.position.set((i - 2) * SPACING, 0, 0); b.setT(i); }
  });
  if (m === 'single') blocks[0].setT(state.t);
  goCamera(m, instant);
}
function setT(t) {
  state.t = Math.min(4, Math.max(0, t));
  if (state.mode === 'single') blocks[0].setT(state.t);
  document.getElementById('slider').value = state.t;
  const si = Math.round(state.t);
  document.getElementById('scTitle').textContent = STAGES[si].name;
  document.getElementById('scDesc').textContent = STAGES[si].desc;
  document.querySelectorAll('#bar [data-s]').forEach((b) => b.classList.toggle('on', +b.dataset.s === si));
}
function tweenTo(s) {
  if (state.mode === 'overview') setMode('single');
  state.playing = false; document.getElementById('play').textContent = '▶ 播放';
  state.tweenFrom = state.t; state.tweenTo = s; state.tweenT0 = performance.now();
}

document.querySelectorAll('#bar [data-s]').forEach((b) => b.addEventListener('click', () => tweenTo(+b.dataset.s)));
document.getElementById('slider').addEventListener('input', (e) => {
  if (state.mode === 'overview') setMode('single');
  state.playing = false; state.tweenT0 = -1; document.getElementById('play').textContent = '▶ 播放';
  setT(+e.target.value);
});
document.getElementById('play').addEventListener('click', () => {
  if (state.mode === 'overview') setMode('single');
  state.playing = !state.playing; state.tweenT0 = -1;
  if (state.playing && state.t >= 3.99) setT(0);
  document.getElementById('play').textContent = state.playing ? '❚❚ 暫停' : '▶ 播放';
});
document.getElementById('mode').addEventListener('click', () => setMode(state.mode === 'single' ? 'overview' : 'single'));
document.getElementById('tags').addEventListener('click', (e) => { state.tags = !state.tags; e.currentTarget.classList.toggle('on', state.tags); });

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  linesEl.setAttribute('viewBox', `0 0 ${innerWidth} ${innerHeight}`);
}
addEventListener('resize', () => { resize(); goCamera(state.mode, true); });

function updateLabels() {
  const single = state.mode === 'single';
  const P = blocks[0].P;
  const near = Math.round(state.t);
  const op = Math.max(0, 1 - Math.abs(state.t - near) * 2.6);

  stageLabels.forEach((arr, si) => arr.forEach((L) => {
    const show = single && state.tags && si === near && op > 0.02;
    L.el.style.display = show ? '' : 'none'; L.ln.g.style.display = show ? '' : 'none';
    if (!show) return;
    const [ax, ay] = L.fn(P);
    const [sx, sy] = project(ax, ay, 0);
    const lx = sx + L.off[0], ly = sy + L.off[1];
    L.el.style.left = lx + 'px'; L.el.style.top = ly + 'px'; L.el.style.opacity = op;
    const len = Math.hypot(L.off[0], L.off[1]) || 1;
    const ex = lx - (L.off[0] / len) * 18, ey = ly - (L.off[1] / len) * 14;
    L.ln.l.setAttribute('x1', sx); L.ln.l.setAttribute('y1', sy); L.ln.l.setAttribute('x2', ex); L.ln.l.setAttribute('y2', ey);
    L.ln.c.setAttribute('cx', sx); L.ln.c.setAttribute('cy', sy); L.ln.g.style.opacity = op;
  }));

  // 層次括號
  const yT = TOPY, yE = yT - 0.1, yF = 0.4 - P.Push * 0.2;
  const ranges = [[yE, yT], [yF, yE], [0, yF]];
  layerLabels.forEach((L, i) => {
    const show = single && state.tags;
    L.el.style.display = show ? '' : 'none'; L.br.style.display = show ? '' : 'none';
    if (!show) return;
    const [lo, hi] = ranges[i];
    const a = project(-1, hi, 0), b = project(-1, lo, 0);
    const o = 16;
    L.br.setAttribute('d', `M${a[0] - 4},${a[1] + 2} H${a[0] - o} V${b[1] - 2} H${b[0] - 4}`);
    L.el.style.left = (a[0] - o - 28) + 'px'; L.el.style.top = (a[1] + b[1]) / 2 + 'px';
    L.el.style.transform = 'translate(-100%,-50%)';
  });

  overviewLabels.forEach((el, i) => {
    el.style.display = !single && state.tags ? '' : 'none';
    if (single || !state.tags) return;
    const [sx, sy] = project(0, -0.1, 0.2, blocks[i].group);
    el.style.left = sx + 'px'; el.style.top = (sy + 36) + 'px'; el.style.textAlign = 'center';
  });
}

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  if (state.tweenT0 >= 0) {
    const k = Math.min(1, (now - state.tweenT0) / (900 + 450 * Math.abs(state.tweenTo - state.tweenFrom)));
    setT(lerp(state.tweenFrom, state.tweenTo, ease(k)));
    if (k >= 1) state.tweenT0 = -1;
  } else if (state.playing && state.mode === 'single') {
    if (state.pause > 0) state.pause -= dt;
    else {
      const prev = state.t, nxt = prev + dt * 0.32;
      if (Math.floor(nxt + 1e-6) !== Math.floor(prev + 1e-6) && Math.floor(nxt) > Math.floor(prev) && nxt < 4) { setT(Math.floor(nxt)); state.pause = 1.1; }
      else if (nxt >= 4) { setT(4); state.playing = false; document.getElementById('play').textContent = '▶ 播放'; }
      else setT(nxt);
    }
  }
  if (camGoal.t0 >= 0) {
    const k = Math.min(1, (now - camGoal.t0) / 900), e = ease(k);
    camera.position.lerpVectors(camGoal.fromPos, camGoal.pos, e);
    controls.target.lerpVectors(camGoal.fromTgt, camGoal.tgt, e);
    if (k >= 1) camGoal.t0 = -1;
  }
  controls.update();
  renderer.render(scene, camera);
  updateLabels();
  requestAnimationFrame(frame);
}

window.addEventListener('error', (e) => { errBox.textContent += e.message + '\n'; });
resize();
setMode('single', true);
setT(0);
requestAnimationFrame(frame);

// 供測試與後續(摘除遊戲)延伸使用
window.__cyst = { setT, setMode, tweenTo, blocks, state, camera, controls, paramsAt, THREE, scene, renderer };
