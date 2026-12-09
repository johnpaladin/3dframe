// 粉瘤摘除遊戲:① 劃開 → ② 剝離囊壁 → ③ 取出
// 皮膚為頂視的手術視野;囊袋是真 3D 物件,囊壁剝離程度由 44 個黏連點驅動(shader 內即時渲染)。
import * as THREE from 'three';

const SAC_BASE = new THREE.Vector3(0, -0.56, 0);
const SAC_SCALE = new THREE.Vector3(0.53, 0.50, 0.50);
const NN = 44;

/* ---------------- GLSL 共用 ---------------- */
const NOISE = /* glsl */`
float h21(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float vn2(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(h21(i),h21(i+vec2(1.,0.)),f.x),mix(h21(i+vec2(0.,1.)),h21(i+vec2(1.,1.)),f.x),f.y); }
float fbm2(vec2 p){ float s=0.,a=.5; for(int i=0;i<5;i++){ s+=a*vn2(p); p=p*2.03+vec2(7.1,3.7); a*=.5; } return s; }
float h31(vec3 p){ p=fract(p*vec3(.1031,.1030,.0973)); p+=dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
float vn3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(mix(h31(i),h31(i+vec3(1.,0.,0.)),f.x),mix(h31(i+vec3(0.,1.,0.)),h31(i+vec3(1.,1.,0.)),f.x),f.y),
             mix(mix(h31(i+vec3(0.,0.,1.)),h31(i+vec3(1.,0.,1.)),f.x),mix(h31(i+vec3(0.,1.,1.)),h31(i+vec3(1.,1.,1.)),f.x),f.y),f.z); }
float fbm3(vec3 p){ float s=0.,a=.5; for(int i=0;i<4;i++){ s+=a*vn3(p); p=p*2.02+vec3(5.2,1.3,3.7); a*=.5; } return s; }
vec2 h22(vec2 p){ float n=h21(p); return vec2(n,h21(p+n+17.3)); }
vec3 voro(vec2 p){ vec2 ip=floor(p), fp=fract(p); float f1=8., f2=8.;
  for(int j=-1;j<=1;j++) for(int i=-1;i<=1;i++){ vec2 g=vec2(float(i),float(j)); vec2 o=h22(ip+g); vec2 r=g+o*.85+.075-fp; float d=dot(r,r);
    if(d<f1){ f2=f1; f1=d; } else if(d<f2){ f2=d; } }
  return vec3(sqrt(f1), sqrt(f2)-sqrt(f1), 0.); }
`;

const PERTURB = /* glsl */`
vec3 perturb(vec3 N, vec3 p, float h){
  vec3 dpdx=dFdx(p), dpdy=dFdy(p); float dhx=dFdx(h), dhy=dFdy(h);
  vec3 r1=cross(dpdy,N), r2=cross(N,dpdx); float det=dot(dpdx,r1);
  return normalize(abs(det)*N - sign(det)*(dhx*r1+dhy*r2));
}
`;

const CLIP = /* glsl */`
uniform vec2 uClipN, uClipC; uniform float uClipO;
bool clipped(vec2 xz){ return dot(xz-uClipC,uClipN)>uClipO; }
`;

const WOUND = /* glsl */`
uniform vec2 uC, uD; uniform float uL, uA, uHw, uTime;
uniform vec4 uPress, uRip;
float domeH(vec2 p){ return 0.2*exp(-dot(p,p)/0.35); }
void lens(vec2 p, out float s, out float n, out float e){
  vec2 q=p-uC; vec2 pr=vec2(-uD.y,uD.x);
  s=dot(q,uD)/(max(uL,0.001)*0.5); n=dot(q,pr);
  e=abs(n)-uA*uHw*sqrt(max(1.0-s*s,0.0));
}
// 按壓凹陷、漣漪、呼吸:皮膚的柔軟回應
float extraH(vec2 pp){
  vec2 dq=pp-uPress.xy;
  float h=-uPress.z*0.13*exp(-dot(dq,dq)/0.16);
  float rr=length(pp-uRip.xy);
  h+=uRip.z*sin(rr*15.0-uRip.w*12.0)*exp(-rr*1.7);
  h+=0.0035*sin(uTime*1.5+pp.x*1.4+pp.y*0.9);
  return h;
}
vec3 skinSurf(vec2 p){
  float s,n,e; lens(p,s,n,e);
  float inS=1.0-smoothstep(0.9,1.2,abs(s));
  float lip=uA*0.055*exp(-max(e,0.0)/0.07)*inS;
  float roll=uA*0.03*exp(-pow((e-0.03)/0.03,2.0))*inS*step(0.0,e);
  vec2 pr=vec2(-uD.y,uD.x);
  vec2 pp=p+pr*sign(n)*lip*0.9;
  return vec3(pp.x, domeH(pp)-lip+roll+extraH(pp), pp.y);
}
`;

/* ---------------- 皮膚 ---------------- */
const SKIN_VERT = WOUND + /* glsl */`
varying vec3 vP; varying vec3 vN; varying vec2 vXZ;
void main(){
  vec2 p=position.xz;
  vec3 p0=skinSurf(p), px=skinSurf(p+vec2(0.012,0.)), pz=skinSurf(p+vec2(0.,0.012));
  vN=normalize(cross(pz-p0,px-p0));
  vP=p0; vXZ=p;
  gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.0);
}`;

const SKIN_FRAG = CLIP + WOUND + NOISE + PERTURB + /* glsl */`
precision highp float;
uniform float uCut, uGuide, uBlood; uniform vec2 uP0, uP1;
varying vec3 vP; varying vec3 vN; varying vec2 vXZ;
float segD(vec2 p, vec2 a, vec2 b){ vec2 pa=p-a, ba=b-a; float h=clamp(dot(pa,ba)/max(dot(ba,ba),1e-5),0.,1.); return length(pa-ba*h); }
void main(){
  if(clipped(vP.xz)) discard;
  float s,n,e; lens(vXZ,s,n,e);
  float inL=step(abs(s),1.0);
  if(inL>0.5 && e<0.0 && uA>0.002) discard;
  vec2 q=vXZ;
  vec3 v=voro(q*13.0+vec2(3.,7.));
  vec3 col=mix(vec3(0.94,0.76,0.70), vec3(0.965,0.82,0.76), fbm2(q*5.));
  col*=1.0-0.075*(1.0-smoothstep(0.0,0.09,v.y));
  col*=0.96+0.08*vn2(q*80.);
  // 開口(黑頭)
  float pd=length(vXZ);
  col=mix(col, vec3(0.80,0.60,0.56), smoothstep(0.075,0.04,pd)*0.7);
  col=mix(col, vec3(0.10,0.07,0.06), smoothstep(0.036,0.026,pd));
  // 切口邊緣
  float edge=smoothstep(0.035,0.0,e)*inL*step(0.002,uA);
  col=mix(col, vec3(0.97,0.80,0.74), edge*0.85);
  col=mix(col, vec3(0.72,0.07,0.10), smoothstep(0.011+0.035*uBlood,0.0,e)*inL*step(0.002,uA));
  float thin=smoothstep(0.007,0.0,abs(n))*inL*step(0.01,uL)*(1.0-smoothstep(0.0,0.2,uA));
  col=mix(col, vec3(0.65,0.08,0.10), thin);
  // 虛線導引(沿皮膚張力線通過開口)
  if(uGuide>0.5){
    float gx=abs(vXZ.x), gz=abs(vXZ.y);
    float dash=step(0.5,fract(vXZ.x*7.0));
    float on=smoothstep(0.012,0.004,gz)*step(gx,0.78)*dash;
    float cap=smoothstep(0.03,0.018,length(vec2(gx-0.78,gz)));
    float pulse=0.75+0.25*sin(uTime*3.0);
    col=mix(col, vec3(1.0,0.98,0.95), max(on,cap)*0.85*pulse);
  }
  // 拖曳中的切線
  if(uCut>0.5){
    float d=segD(vXZ,uP0,uP1);
    col=mix(col, vec3(0.80,0.08,0.12), smoothstep(0.013,0.006,d));
    col=mix(col, vec3(1.0,0.85,0.8), smoothstep(0.022,0.012,length(vXZ-uP1))*0.9);
  }
  vec3 N=normalize(vN);
  N=perturb(N,vP,fbm2(vXZ*70.0)*0.0016+fbm2(vXZ*22.0)*0.0035);
  vec3 L=normalize(vec3(-0.4,0.85,0.5)); vec3 V=normalize(cameraPosition-vP);
  float ndl=dot(N,L);
  float dif=clamp((ndl+0.45)/1.45,0.0,1.0);            // 包覆式漫射,暗部不死黑
  float sp=pow(max(dot(normalize(L+V),N),0.0),22.0);
  float fres=pow(1.0-max(dot(N,V),0.0),3.0);
  vec3 sss=vec3(0.95,0.30,0.22)*smoothstep(0.55,-0.1,ndl)*0.16;   // 次表面散射:陰影交界泛紅
  col=col*(0.62+0.46*dif)+sss*col+0.06*sp+vec3(1.0,0.86,0.78)*fres*0.10;
  // 切口附近組織因擠壓更紅潤
  col=mix(col, col*vec3(1.06,0.88,0.86), smoothstep(0.16,0.0,e)*inL*step(0.01,uA)*0.6);
  gl_FragColor=vec4(col,1.0);
}`;

/* ---------------- 切口壁(皮膚切面 → 囊袋口) ---------------- */
const WALL_VERT = WOUND + /* glsl */`
attribute float aTh; attribute float aV;
varying float vV; varying vec3 vP;
void main(){
  vec2 pr=vec2(-uD.y,uD.x);
  float ct=cos(aTh), st=sin(aTh);
  vec2 lp=uC+uD*(uL*0.5)*ct+pr*(uA*uHw*st);
  float inS0=1.0-smoothstep(0.9,1.2,abs(ct));
  float lip0=uA*0.055*inS0;
  vec2 lpp=lp+pr*sign(st)*lip0*0.9;
  float topY=domeH(lpp)-lip0+uA*0.03*0.368*inS0+extraH(lpp);
  vec2 cp=uD*0.41*ct+pr*0.41*st;
  float k=smoothstep(0.0,1.0,aV);
  vec2 xz=mix(lpp,cp,k);
  float y=mix(topY,-0.14,pow(aV,0.85));
  vV=aV; vP=vec3(xz.x,y,xz.y);
  gl_Position=projectionMatrix*viewMatrix*vec4(vP,1.0);
}`;

const WALL_FRAG = CLIP + NOISE + /* glsl */`
precision highp float;
uniform float uBlood;
varying float vV; varying vec3 vP;
void main(){
  if(clipped(vP.xz)) discard;
  vec3 N=normalize(cross(dFdx(vP),dFdy(vP)));
  vec3 V=normalize(cameraPosition-vP); if(dot(N,V)<0.) N=-N;
  float v=vV;
  vec3 rim=vec3(0.98,0.82,0.76), mid=vec3(0.90,0.50,0.50), deep=vec3(0.52,0.16,0.19);
  vec3 col=mix(rim,mid,smoothstep(0.03,0.28,v)); col=mix(col,deep,smoothstep(0.35,0.95,v));
  float fat=smoothstep(0.30,0.40,v)*smoothstep(0.62,0.52,v);
  col=mix(col, vec3(0.92,0.74,0.36), fat*0.18*(0.5+0.5*vn2(vP.xz*18.0+v*6.0)));
  col*=0.88+0.2*fbm2(vec2(vP.x*9.0+vP.z*7.0, v*14.0));
  col=mix(col, vec3(0.62,0.04,0.07), uBlood*smoothstep(0.05,0.7,v)*0.85);
  vec3 L=normalize(vec3(-0.4,0.85,0.5));
  float dif=max(dot(N,L),0.0);
  float sp=pow(max(dot(normalize(L+V),N),0.0),30.0);
  col=col*(0.45+0.55*dif)*(1.0-0.45*smoothstep(0.2,1.0,v))+0.10*sp;
  gl_FragColor=vec4(col,1.0);
}`;

/* ---------------- 囊袋周圍的空腔 ---------------- */
const CAV_VERT = /* glsl */`
varying vec3 vWP;
void main(){ vec4 wp=modelMatrix*vec4(position,1.0); vWP=wp.xyz; gl_Position=projectionMatrix*viewMatrix*wp; }`;
const CAV_FRAG = CLIP + NOISE + /* glsl */`
precision highp float;
uniform float uBlood;
varying vec3 vWP;
void main(){
  if(vWP.y>-0.14) discard;
  if(clipped(vWP.xz)) discard;
  float t=smoothstep(-0.14,-1.1,vWP.y);
  vec3 col=mix(vec3(0.88,0.44,0.44), vec3(0.40,0.11,0.14), t);
  col*=0.85+0.3*fbm3(vWP*11.0);
  float vein=smoothstep(0.03,0.0,abs(fbm3(vWP*6.0+2.0)-0.5));
  col=mix(col, vec3(0.70,0.18,0.22), vein*0.35);
  col=mix(col, vec3(0.55,0.03,0.06), uBlood*0.7);
  gl_FragColor=vec4(col,1.0);
}`;

/* ---------------- 剖面帽(皮膚切面) ---------------- */
const CAP_VERT = /* glsl */`
varying vec2 vL;
void main(){ vL=position.xy; gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.0); }`;
const CAP_FRAG = NOISE + /* glsl */`
precision highp float;
uniform vec2 uCapC, uCapD, uHitUV;
uniform float uU0, uPd, uL, uA, uBlood, uTime, uLower, uSacOn;
uniform vec4 uNodes[${NN}]; uniform vec4 uToolD, uToolC;
uniform vec3 uJelly, uSacP, uSacS;
varying vec2 vL;

float shapeR(vec3 d){
  float bump=0.20*(fbm3(d*1.25+vec3(1.7,0.3,2.1))-0.5)+0.05*(fbm3(d*3.1+4.0)-0.5)+0.012*(vn3(d*6.0)-0.5);
  vec3 q=d*(1.0+bump); q.x*=1.0+0.12*d.x; q.z*=1.0-0.08*d.x; return length(q);
}
float attachAt(vec3 d){
  float sum=0.0;
  for(int i=0;i<${NN};i++){ float dd=2.0-2.0*dot(d,uNodes[i].xyz); sum+=uNodes[i].w*exp(-dd/0.16); }
  sum+=uLower*smoothstep(-0.30,-0.65,d.y)*1.6;
  return smoothstep(0.12,0.85,1.0-exp(-sum*1.5));
}
void main(){
  float u=vL.x, y=vL.y;
  vec2 xz=uCapC+uCapD*u;
  if(abs(xz.x)>2.3||abs(xz.y)>1.55) discard;
  float top=0.2*exp(-dot(xz,xz)/0.35);

  float rC=sqrt(max(0.36-uPd*uPd,0.0));
  float dCav=length(vec2(u-uU0,y+0.58))-rC;
  float dCh=1.0;
  if(y>-0.14){
    float tt=clamp((top-y)/(top+0.14),0.0,1.0);
    float kk=smoothstep(0.0,1.0,pow(tt,1.0/0.85));
    dCh=abs(u-mix(0.0,uU0,kk))-mix(uL*0.5*clamp(uA,0.0,1.2), sqrt(max(0.168-uPd*uPd,0.0)), kk);
  }
  bool inCav=(y<=-0.14 && dCav<0.0);
  bool inCh=(y>-0.14 && dCh<0.0);

  vec3 col=vec3(0.0); bool drawn=false;

  // ======== 切面中的囊腫:囊壁 / 間隙 / 層狀角質 ========
  if(uSacOn>0.5){
    vec3 pw=vec3(xz.x,y,xz.y);
    vec3 loc=(pw-uSacP)/uSacS-uJelly*0.4;
    float rho=length(loc); vec3 dir=loc/max(rho,1e-4);
    float Rb=shapeR(dir)-uToolD.w*0.14*exp(-(2.0-2.0*dot(dir,uToolD.xyz))/0.12);
    float att=attachAt(dir);
    float ucs=dot(uSacP.xz-uCapC,uCapD);
    vec2 q=vec2(u-ucs,y-uSacP.y);
    float ang=atan(q.y,q.x);
    float edge=Rb-rho;
    if(edge>0.0){
      // --- 囊壁(外環):珍珠灰白,外緣深色輪廓,內緣淡線 ---
      vec3 wall=mix(vec3(0.86,0.87,0.90),vec3(0.97,0.96,0.96),0.5+0.5*vn2(vec2(ang*9.0,rho*6.0)));
      wall=mix(wall,vec3(0.93,0.78,0.78),att*0.28);
      wall=mix(wall,vec3(0.38,0.40,0.46),smoothstep(0.016,0.0,edge));
      wall=mix(wall,vec3(0.62,0.64,0.70),smoothstep(0.012,0.0,abs(edge-0.078))*0.8);
      wall*=0.92+0.12*smoothstep(0.0,0.07,edge);
      // --- 層狀角質:一圈圈起伏的奶油層 ---
      float r=length(q)/0.46;
      float warp=0.16*fbm2(q*6.0+1.3)+0.05*sin(ang*3.0+r*6.0);
      float rr=(r+warp)*13.0; float fr=fract(rr);
      float fold=smoothstep(0.0,0.5,fr)*smoothstep(1.0,0.5,fr);
      vec3 ker=mix(vec3(0.93,0.87,0.74),vec3(1.0,0.985,0.95),fold);
      ker*=1.0-0.14*(smoothstep(0.12,0.0,fr)+smoothstep(0.88,1.0,fr));
      ker*=0.95+0.07*sin(ang*7.0+r*18.0+warp*10.0)*smoothstep(0.2,0.9,r);
      float rim=smoothstep(0.0,0.30,edge-0.078);
      ker*=mix(0.78,1.0,rim);                                   // 貼近囊壁處的暗部
      vec2 hq=q-vec2(-0.12,0.15); ker+=exp(-dot(hq,hq)/0.022)*0.14;   // 濕潤高光
      col=mix(ker,wall,smoothstep(0.078+0.008,0.078-0.008,edge));
      drawn=true;
    } else if(inCav){
      // --- 囊壁與組織之間的間隙:黏連時灰白帶纖維,剝開後變深紅 ---
      float gd=smoothstep(0.0,0.2,-edge);
      vec3 gc=mix(vec3(0.50,0.12,0.15),vec3(0.83,0.83,0.86),att);
      gc*=mix(0.55,1.0,smoothstep(0.0,0.10,-edge));
      float fa=h21(vec2(floor(ang*40.0),3.3));
      float fl=smoothstep(0.16,0.0,abs(fract(ang*40.0)-0.5-(fa-0.5)*0.5))*step(0.30,fa)*att;
      gc=mix(gc,vec3(0.98,0.84,0.82),fl*0.75);
      col=gc; drawn=true;
    }
    // 頸部(通往開口的細管)
    if(!drawn && uPd<0.04){
      float nh=sqrt(max(0.0016-uPd*uPd,0.0)); float du=abs(u-uU0);
      float yn0=uSacP.y+0.25, yn1=uSacP.y+0.70;
      yn1=min(yn1,top+0.002);
      if(du<nh+0.010 && y>yn0 && y<yn1){
        vec3 nc=mix(vec3(0.99,0.96,0.88),vec3(0.92,0.86,0.74),vn2(vec2(u*80.0,y*10.0)));
        nc=mix(nc,vec3(0.78,0.79,0.84),smoothstep(nh-0.010,nh,du));
        nc=mix(nc,vec3(0.38,0.40,0.46),smoothstep(0.004,0.0,abs(du-nh-0.006)));
        nc=mix(nc,vec3(0.78,0.30,0.30),smoothstep(0.02,0.0,yn1-y)*0.7);
        col=nc; drawn=true;
      }
    }
  }

  // ======== 周圍組織 ========
  if(!drawn){
    if(y>top) discard;
    if(inCh) discard;
    if(inCav) discard;                       // 3D 囊袋模式:露出後方空腔
    float dd=clamp((top-y)/(1.9+top),0.0,1.0);
    col=vec3(0.851,0.627,0.612);
    col=mix(col,vec3(0.88,0.62,0.66),smoothstep(0.0,0.02,dd)*smoothstep(0.045,0.02,dd)*0.7);   // 表皮(偏紫的一層)
    col=mix(col,vec3(0.95,0.78,0.72),smoothstep(0.0,0.008,dd)*smoothstep(0.016,0.008,dd)*0.6);  // 角質層
    col=mix(col,vec3(0.94,0.69,0.66),smoothstep(0.04,0.10,dd));
    col=mix(col,vec3(0.94,0.80,0.40),smoothstep(0.49,0.52,dd));
    col=mix(col,vec3(0.91,0.74,0.30),smoothstep(0.52,0.60,dd));
    col=mix(col,vec3(0.85,0.553,0.549),smoothstep(0.79,0.84,dd));
    col=mix(col,vec3(0.725,0.408,0.43),smoothstep(0.84,1.0,dd));
    // 真皮:彎曲的纖維線
    float ln=abs(fbm2(vec2(u,y)*vec2(2.6,2.2)+11.0)-0.5);
    float dermM=smoothstep(0.05,0.10,dd)*smoothstep(0.50,0.46,dd);
    col*=1.0-0.14*(1.0-smoothstep(0.0,0.013,ln))*dermM;
    col*=0.95+0.10*fbm2(vec2(u*2.2,y*9.0)+3.0);
    // 脂肪:橘黃小格
    float fatM=smoothstep(0.49,0.53,dd)*smoothstep(0.80,0.76,dd);
    vec3 vr=voro(vec2(u,y)*8.0+vec2(1.3,2.7));
    vec3 fc=mix(vec3(1.0,0.88,0.50),vec3(0.93,0.70,0.25),smoothstep(0.0,0.5,vr.x));
    fc=mix(fc,vec3(0.82,0.55,0.18),1.0-smoothstep(0.0,0.07,vr.y));
    fc+=0.10*smoothstep(0.30,0.05,vr.x);
    col=mix(col,fc,fatM*0.92);
    // 脂肪下緣的血管(藍紅細線)
    float lv=abs(dd-(0.812+0.010*sin(u*6.0)+0.006*sin(u*17.0+1.0)));
    col=mix(col,vec3(0.78,0.30,0.34),smoothstep(0.011,0.004,lv)*0.8);
    col=mix(col,vec3(0.32,0.42,0.78),smoothstep(0.0065,0.0015,abs(lv-0.003))*0.95);
    // 空腔 / 通道的邊緣
    float de=(y<=-0.14)?abs(dCav):abs(dCh);
    col=mix(col,vec3(0.70,0.09,0.12),smoothstep(0.045,0.0,de)*(0.45+0.45*uBlood)*(y>-0.14?1.0:0.0));
    col=mix(col,vec3(0.90,0.90,0.93),smoothstep(0.016,0.0,de)*(y<=-0.14?1.0:0.0)*step(0.5,uSacOn)*0.85);
    col*=0.95;
  }

  // 游標環
  if(uToolC.w>0.5){
    float dh=length(vec2(u,y)-uHitUV);
    col=mix(col,uToolC.rgb,smoothstep(0.012,0.0,abs(dh-0.11))*0.9);
  }
  gl_FragColor=vec4(col,1.0);
}`;

/* ---------------- 空腔前側薄膜(切開後仍能看出囊袋被組織包住) ---------------- */
const VEIL_VERT = /* glsl */`
varying vec3 vWP; varying vec3 vNn;
void main(){ vec4 wp=modelMatrix*vec4(position,1.0); vWP=wp.xyz; vNn=normalize(mat3(modelMatrix)*position); gl_Position=projectionMatrix*viewMatrix*wp; }`;
const VEIL_FRAG = CLIP + /* glsl */`
precision highp float;
uniform float uVeil;
varying vec3 vWP; varying vec3 vNn;
void main(){
  if(vWP.y>-0.14) discard;
  if(dot(vWP.xz-uClipC,uClipN)<=0.0) discard;
  vec3 V=normalize(cameraPosition-vWP);
  float f=pow(1.0-max(dot(normalize(vNn),V),0.0),2.0);
  gl_FragColor=vec4(vec3(0.95,0.52,0.52), uVeil*(0.07+0.42*f));
}`;

/* ---------------- 囊袋(核心) ---------------- */
const SAC_VERT = NOISE + /* glsl */`
uniform vec4 uToolD, uGrip; uniform vec3 uJelly, uGripP; uniform float uTime, uWob;
varying vec3 vDir; varying vec3 vWP; varying vec3 vWN;
vec3 sacP(vec3 d){
  float bump=0.20*(fbm3(d*1.25+vec3(1.7,0.3,2.1))-0.5)+0.05*(fbm3(d*3.1+4.0)-0.5)+0.012*(vn3(d*6.0)-0.5);
  vec3 q=d*(1.0+bump);
  q.x*=1.0+0.12*d.x; q.z*=1.0-0.08*d.x;                              // 偏蛋形,不是正圓
  float dd=2.0-2.0*dot(d,uToolD.xyz);
  q-=uToolD.xyz*uToolD.w*0.28*exp(-dd/0.13);                       // 按壓:柔軟地凹下去
  q+=d*uToolD.w*0.06*exp(-pow(dd-0.42,2.0)/0.05);                   // 周圍鼓起(體積守恆)
  // 鑷子夾住:被夾處順勢被拉長,夾口處捏出凹痕
  float gg=pow(clamp(dot(d,uGrip.xyz)*0.5+0.5,0.0,1.0),3.0)*uGrip.w;
  q+=uGripP*gg;
  q-=uGrip.xyz*uGrip.w*0.05*exp(-(2.0-2.0*dot(d,uGrip.xyz))/0.03);
  float w=0.5+0.5*d.y;
  q+=uJelly*(w*w);                                                  // 慣性拖尾:上半部慢半拍
  q.xz*=1.0-uJelly.y*0.35; q.y*=1.0+uJelly.y*0.5;                  // 上下晃動時的壓縮/拉長
  q*=1.0+uWob*0.03*sin(uTime*16.0+d.y*7.0+d.x*5.0);
  return q;
}
void main(){
  vec3 d=normalize(position);
  vec3 t1=normalize(cross(d, abs(d.y)<0.99?vec3(0.,1.,0.):vec3(1.,0.,0.))), t2=cross(d,t1);
  vec3 q0=sacP(d), q1=sacP(normalize(d+t1*0.02)), q2=sacP(normalize(d+t2*0.02));
  vec3 n=cross(q1-q0,q2-q0); if(dot(n,d)<0.) n=-n;
  vDir=d;
  vec4 wp=modelMatrix*vec4(q0,1.0); vWP=wp.xyz;
  mat3 nm=transpose(inverse(mat3(modelMatrix)));
  vWN=normalize(nm*normalize(n));
  gl_Position=projectionMatrix*viewMatrix*wp;
}`;

const SAC_FRAG = NOISE + PERTURB + /* glsl */`


precision highp float;
uniform vec4 uNodes[${NN}];
uniform vec4 uToolD, uToolC;
uniform float uLower, uDamage, uTime;
varying vec3 vDir; varying vec3 vWP; varying vec3 vWN;
void main(){
  vec3 d=normalize(vDir);
  float sum=0.0;
  for(int i=0;i<${NN};i++){ float dd=2.0-2.0*dot(d,uNodes[i].xyz); sum+=uNodes[i].w*exp(-dd/0.16); }
  sum+=uLower*smoothstep(-0.30,-0.65,d.y)*1.6;
  float att=smoothstep(0.12,0.85,1.0-exp(-sum*1.5));

  vec3 N=normalize(vWN);
  float hgt=fbm3(d*8.0)*0.004;
  N=perturb(N,vWP,hgt);
  vec3 V=normalize(cameraPosition-vWP);
  float fres=pow(1.0-max(dot(N,V),0.0),3.0);

  // 囊壁(已剝離):珍珠白、濕亮、可見微血管,透出內部角質
  vec3 wall=vec3(0.985,0.925,0.72);
  float vn=abs(fbm3(d*7.0+3.0)-0.5);
  wall=mix(wall, vec3(0.90,0.50,0.44), smoothstep(0.022,0.0,vn)*0.16);
  wall=mix(wall, vec3(0.99,0.84,0.46), 0.34*(1.0-fres));
  wall=mix(wall, vec3(1.0,0.96,0.84), fres*0.40);

  // 黏連組織(未剝離):粉紅帶白色纖維
  float streak=smoothstep(0.42,0.78,fbm3(vec3(d.x*16.0,d.y*4.0,d.z*16.0)+1.0));
  vec3 tis=mix(vec3(0.88,0.40,0.38), vec3(0.99,0.84,0.74), streak);
  tis=mix(tis, vec3(0.66,0.16,0.20), smoothstep(0.7,0.9,fbm3(d*9.0+7.0))*0.5);

  vec3 col=mix(wall,tis,att);
  col=mix(col, vec3(0.92,0.70,0.40), uDamage*0.45*smoothstep(0.4,0.8,fbm3(d*5.0+uTime*0.0)));

  vec3 L=normalize(vec3(-0.4,0.85,0.5));
  float ndl=dot(N,L);
  float dif=clamp((ndl+0.5)/1.5,0.0,1.0);
  vec3 H=normalize(L+V);
  float sp=pow(max(dot(H,N),0.0),85.0)*mix(1.0,0.35,att);
  vec3 Rf=reflect(-V,N); float env=pow(max(dot(Rf,normalize(vec3(-0.3,0.9,0.35))),0.0),9.0)*0.28*(1.0-att);
  float sp2=pow(max(dot(H,N),0.0),10.0)*0.07;
  vec3 sssC=mix(vec3(0.95,0.55,0.45),vec3(0.98,0.80,0.55),1.0-att);
  col=col*(0.55+0.50*dif)+sssC*smoothstep(0.5,-0.2,ndl)*0.20+vec3(1.0,0.97,0.92)*(sp*1.0+sp2+env);
  col+=fres*0.10*(1.0-att);
  // 囊壁輪廓
  col*=1.0-0.22*smoothstep(0.55,1.0,fres)*(1.0-att);

  // 器械游標環
  float td=sqrt(max(2.0-2.0*dot(d,uToolC.xyz*0.0+uToolD.xyz),0.0));
  float ring=smoothstep(0.035,0.0,abs(td-0.30))*step(0.5,uToolC.w);
  col=mix(col, vec3(0.1,0.75,0.4), 0.0);
  gl_FragColor=vec4(col,1.0);
  gl_FragColor.rgb=mix(gl_FragColor.rgb, vec3(1.0), 0.0);
  gl_FragColor.rgb=mix(gl_FragColor.rgb, uToolC.rgb, ring*0.85);
}`;

/* ---------------- 遊戲主體 ---------------- */
export function createGame(renderer, hud) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 50);
  const camBase = new THREE.Vector3(0, 3.9, 3.3);
  const camLook = new THREE.Vector3(0, -0.1, 0.1);
  camera.position.copy(camBase); camera.lookAt(camLook);

  scene.add(new THREE.HemisphereLight(0xfff4e6, 0xd9b8a0, 1.2));
  const key = new THREE.DirectionalLight(0xffffff, 1.4); key.position.set(-1.5, 4, 2); scene.add(key);

  // 共用的切口參數
  const U = {
    uC: { value: new THREE.Vector2() }, uD: { value: new THREE.Vector2(1, 0) },
    uL: { value: 0.001 }, uA: { value: 0 }, uHw: { value: 0.45 },
    uCut: { value: 0 }, uP0: { value: new THREE.Vector2() }, uP1: { value: new THREE.Vector2() },
    uGuide: { value: 1 }, uTime: { value: 0 }, uBlood: { value: 0 },
    uPress: { value: new THREE.Vector4() }, uRip: { value: new THREE.Vector4() },
    uClipN: { value: new THREE.Vector2(0, 1) }, uClipC: { value: new THREE.Vector2() }, uClipO: { value: 99 },
  };
  renderer.localClippingEnabled = true;
  const clipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 1000);

  // 皮膚
  const skinGeo = new THREE.PlaneGeometry(4.6, 3.1, 230, 156); skinGeo.rotateX(-Math.PI / 2);
  const skin = new THREE.Mesh(skinGeo, new THREE.ShaderMaterial({ uniforms: U, vertexShader: SKIN_VERT, fragmentShader: SKIN_FRAG, side: THREE.DoubleSide }));
  skin.frustumCulled = false; scene.add(skin);
  // 皮膚切塊的側面(表皮 / 真皮 / 脂肪 / 筋膜),讓它像一塊組織
  {
    const c = document.createElement('canvas'); c.width = 8; c.height = 256; const g = c.getContext('2d');
    const gr = g.createLinearGradient(0, 0, 0, 256);
    [[0, '#d9a09c'], [0.03, '#e8b3ab'], [0.04, '#f0b8ae'], [0.50, '#eaa59d'], [0.52, '#f0cc66'], [0.80, '#e6b948'], [0.84, '#d98d8c'], [1, '#b9686e']].forEach(([p, col]) => gr.addColorStop(p, col));
    g.fillStyle = gr; g.fillRect(0, 0, 8, 256);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    const mat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, clippingPlanes: [clipPlane] });
    const hx = 2.3, hz = 1.55, H = 1.9;
    const mk = (w, px, pz, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, H), mat); m.position.set(px, -H / 2, pz); m.rotation.y = ry; scene.add(m); };
    mk(2 * hx, 0, hz, 0); mk(2 * hx, 0, -hz, Math.PI); mk(2 * hz, hx, 0, Math.PI / 2); mk(2 * hz, -hx, 0, -Math.PI / 2);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(2 * hx, 2 * hz), new THREE.MeshBasicMaterial({ color: 0xb9686e, clippingPlanes: [clipPlane] })); floor.rotation.x = -Math.PI / 2; floor.position.y = -H; scene.add(floor);
  }

  // 切口壁
  {
    const th = 160, vv = 14, pos = [], aTh = [], aV = [], idx = [];
    for (let j = 0; j <= vv; j++) for (let i = 0; i <= th; i++) { pos.push(0, 0, 0); aTh.push((i / th) * Math.PI * 2); aV.push(j / vv); }
    for (let j = 0; j < vv; j++) for (let i = 0; i < th; i++) { const a = j * (th + 1) + i, b = a + 1, c = a + th + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aTh', new THREE.Float32BufferAttribute(aTh, 1));
    g.setAttribute('aV', new THREE.Float32BufferAttribute(aV, 1));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: U, vertexShader: WALL_VERT, fragmentShader: WALL_FRAG, side: THREE.DoubleSide }));
    m.frustumCulled = false; scene.add(m);
  }

  // 空腔
  const cav = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), new THREE.ShaderMaterial({ uniforms: U, vertexShader: CAV_VERT, fragmentShader: CAV_FRAG, side: THREE.BackSide }));
  cav.scale.setScalar(0.6); cav.position.set(0, -0.58, 0); scene.add(cav);

  // 囊袋
  const nodeU = Array.from({ length: NN }, () => new THREE.Vector4(0, 1, 0, 1));
  const SU = {
    uNodes: { value: nodeU }, uToolD: { value: new THREE.Vector4(0, 1, 0, 0) }, uToolC: { value: new THREE.Vector4(0.2, 0.8, 0.4, 0) },
    uLower: { value: 1 }, uDamage: { value: 0 }, uTime: U.uTime, uWob: { value: 0 }, uJelly: { value: new THREE.Vector3() }, uGrip: { value: new THREE.Vector4(0, 1, 0, 0) }, uGripP: { value: new THREE.Vector3() },
  };
  // 剖面帽與薄膜
  const capU = { uSacOn: { value: 0 }, uHitUV: { value: new THREE.Vector2(-9, -9) }, uSacP: { value: new THREE.Vector3() }, uSacS: { value: SAC_SCALE.clone() },
    uNodes: SU.uNodes, uLower: SU.uLower, uToolD: SU.uToolD, uToolC: SU.uToolC, uJelly: SU.uJelly, uCapC: { value: new THREE.Vector2() }, uCapD: { value: new THREE.Vector2(1, 0) }, uU0: { value: 0 }, uPd: { value: 0 } };
  const capGeo = new THREE.PlaneGeometry(4.6, 2.6); capGeo.translate(0, -0.8, 0);
  const cap = new THREE.Mesh(capGeo, new THREE.ShaderMaterial({ uniforms: Object.assign({}, U, capU), vertexShader: CAP_VERT, fragmentShader: CAP_FRAG, side: THREE.DoubleSide }));
  cap.matrixAutoUpdate = false; cap.visible = false; cap.frustumCulled = false; scene.add(cap);
  const veilU = { uVeil: { value: 0 } };
  const veil = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), new THREE.ShaderMaterial({ uniforms: Object.assign({}, U, veilU), vertexShader: VEIL_VERT, fragmentShader: VEIL_FRAG, transparent: true, depthWrite: false }));
  veil.scale.setScalar(0.6); veil.position.set(0, -0.58, 0); veil.visible = false; veil.renderOrder = 5; scene.add(veil);


  const sacGroup = new THREE.Group(); scene.add(sacGroup);
  const sac = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), new THREE.ShaderMaterial({ uniforms: SU, vertexShader: SAC_VERT, fragmentShader: SAC_FRAG }));
  sac.scale.copy(SAC_SCALE); sacGroup.add(sac);
  // 與皮膚連結的頸部(開口通道)
  const neckMat = new THREE.MeshStandardMaterial({ color: 0xf2e6dc, roughness: 0.35 });
  const neck = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0.40, 0), new THREE.Vector3(0.012, 0.56, 0.01), new THREE.Vector3(0, 0.70, 0)]), 16, 0.04, 10), neckMat);
  sacGroup.add(neck);

  // 黏連點
  const nodes = [];
  for (let i = 0; i < NN; i++) {
    const y = 1 - (1 - Math.cos(1.95)) * ((i + 0.5) / NN), r = Math.sqrt(1 - y * y), ph = i * 2.399963;
    nodes.push({ dir: new THREE.Vector3(r * Math.cos(ph), y, r * Math.sin(ph)), adh: 1, nb: [] });
  }
  nodes.forEach((a, i) => nodes.forEach((b, j) => { if (i !== j && a.dir.dot(b.dir) > Math.cos(0.72)) a.nb.push(j); }));

  // 黏連纖維
  const strandN = NN * 3;
  const strandGeo = new THREE.BufferGeometry();
  strandGeo.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(strandN * 6), 3));
  const strands = new THREE.LineSegments(strandGeo, new THREE.LineBasicMaterial({ color: 0xee9d95, transparent: true, opacity: 0.8 }));
  strands.frustumCulled = false; scene.add(strands);
  const strandRand = Array.from({ length: strandN }, () => [Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5]);

  // 角質粒子
  const PN = 320;
  const pGeo = new THREE.BufferGeometry();
  const pPos = new Float32Array(PN * 3), pVel = new Float32Array(PN * 3);
  pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
  const spr = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); const gr = g.createRadialGradient(32, 32, 2, 32, 32, 30); gr.addColorStop(0, '#fffbe8'); gr.addColorStop(0.7, '#f1e2b4'); gr.addColorStop(1, 'rgba(240,225,180,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const pts = new THREE.Points(pGeo, new THREE.PointsMaterial({ size: 0.11, map: spr, transparent: true, depthWrite: false }));
  pts.frustumCulled = false; pts.visible = false; scene.add(pts);

  // 鑷子
  const forceps = new THREE.Group();
  {
    const fm = new THREE.MeshStandardMaterial({ color: 0xdfe3e8, metalness: 0.55, roughness: 0.3 });
    const g = new THREE.BoxGeometry(0.075, 0.022, 1.0); g.translate(0.0375, 0, 0.5);
    const g2 = new THREE.BoxGeometry(0.075, 0.022, 1.0); g2.translate(-0.0375, 0, 0.5);
    const a = new THREE.Mesh(g, fm), b = new THREE.Mesh(g2, fm); forceps.add(a, b); forceps.userData = { a, b };
    const tipM = new THREE.MeshStandardMaterial({ color: 0x8e949c, metalness: 0.6, roughness: 0.4 });
    [0.0375, -0.0375].forEach((x) => { const t = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.03, 0.12), tipM); t.position.set(x, 0, 0.06); (x > 0 ? a : b).add(t); });
    forceps.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(0.55, 0.78, 0.5).normalize());
    forceps.visible = false; scene.add(forceps);
  }
  const setForcepsOpen = (o) => { forceps.userData.a.rotation.y = o; forceps.userData.b.rotation.y = -o; };

  /* ---- 彈簧(軟體手感) ---- */
  const sp = (x = 0) => ({ x, v: 0 });
  const stepSpring = (o, target, k, c, dt) => {
    const n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n;
    for (let i = 0; i < n; i++) { o.v += (k * (target - o.x) - c * o.v) * h; o.x += o.v * h; }
    return o.x;
  };
  const SP = { a: sp(), skinP: sp(), sacP: sp(), jx: sp(), jy: sp(), jz: sp(), nx: sp(), nz: sp(), pull: sp(), gw: sp(), gx: sp(), gy: sp(), gz: sp() };
  const pressXY = new THREE.Vector2(), prevPos = new THREE.Vector3();
  let rip = { x: 0, z: 0, a: 0, t: 99 };
  const ripple = (x, z, a) => { rip = { x, z, a, t: 0 }; };

  /* ---- 狀態 ---- */
  const S = {
    phase: 'idle', time: 0, hp: 1, a: 0, aTarget: 0, L: 0, stars: 3, down: false, path: [], A: null,
    hitDir: null, hitPoint: null, lastHit: null, speed: 0, tool: { press: 0, col: [0.55, 0.55, 0.55] },
    secActive: false, wasPeel: false, sec: 0, orbit: false, camAz: 0, camAzT: 0, secBasis: null,
    gripActive: false, gripDir: new THREE.Vector3(0, 1, 0), gripDx: 0, bloodT: 0, dragX0: 0,
    lift: 0, ext: null, rupt: 0, startT: 0, cutInfo: null, lowerFrac: 1, dragY0: 0, extractDy: 0, flash: 0,
  };
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.1);
  let onResult = () => {};

  function reset() {
    S.phase = 'incise'; S.time = 0; S.hp = 1; S.a = 0; S.aTarget = 0; S.L = 0; S.down = false; S.path = []; S.A = null;
    Object.values(SP).forEach((o) => { o.x = 0; o.v = 0; }); rip.a = 0; prevPos.copy(SAC_BASE);
    S.lift = 0; S.ext = null; S.rupt = 0; S.cutInfo = null; S.speed = 0; S.flash = 0; S.startT = performance.now();
    S.gripActive = false; S.bloodT = 0; forceps.visible = false; SU.uGrip.value.w = 0;
    S.secActive = false; S.sec = 0; S.orbit = false; S.camAz = 0; S.camAzT = 0; cap.visible = false; veil.visible = false; U.uClipO.value = 99; clipPlane.constant = 1000;
    U.uA.value = 0; U.uL.value = 0.001; U.uGuide.value = 1; U.uCut.value = 0; U.uBlood.value = 0;
    nodes.forEach((n) => (n.adh = 1)); SU.uLower.value = 1; SU.uDamage.value = 0; SU.uToolD.value.w = 0; SU.uToolC.value.w = 0;
    sacGroup.position.copy(SAC_BASE); sacGroup.rotation.set(0, 0, 0); sacGroup.scale.set(1, 1, 1); sacGroup.visible = true; neck.visible = true;
    pts.visible = false; strands.visible = true;
    hud.hint('沿虛線劃開'); hud.progress(null); hud.integrity(null);
    syncNodes();
  }
  function syncNodes() { nodes.forEach((n, i) => nodeU[i].set(n.dir.x, n.dir.y, n.dir.z, n.adh)); }

  function pointerRay(e, rect) {
    ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
  }
  function inLens(x, z, margin = 0) {
    const w = S.cutInfo; if (!w || U.uA.value < 0.05) return false;
    const qx = x - U.uC.value.x, qz = z - U.uC.value.y, d = U.uD.value;
    const s = (qx * d.x + qz * d.y) / (U.uL.value * 0.5), n = -qx * d.y + qz * d.x;
    if (Math.abs(s) >= 1) return false;
    return Math.abs(n) < U.uA.value * U.uHw.value * Math.sqrt(1 - s * s) + margin;
  }
  // 剖面模式:把滑鼠對應到切面上的囊腫(整圈囊壁都看得到、都掃得到)
  function sectionHit(e, rect) {
    pointerRay(e, rect);
    const b = S.secBasis; if (!b) return null;
    const pl = new THREE.Plane().setFromNormalAndCoplanarPoint(new THREE.Vector3(b.n.x, 0, b.n.y), new THREE.Vector3(b.C.x, 0, b.C.y));
    const p = new THREE.Vector3(); if (!ray.ray.intersectPlane(pl, p)) return null;
    const loc = p.clone().sub(sacGroup.position).divide(SAC_SCALE);
    if (loc.length() > 1.5) return null;
    capU.uHitUV.value.set((p.x - b.C.x) * b.d.x + (p.z - b.C.y) * b.d.y, p.y);
    return { point: p, dir: loc.normalize() };
  }
  const hitFor = (e, rect) => (S.secActive && S.phase === 'peel' ? sectionHit(e, rect) : sacHit(e, rect));
  function sacHit(e, rect) {
    pointerRay(e, rect);
    const h = ray.intersectObject(sac, false)[0];
    if (!h) return null;
    const p = h.point;
    const skinY = 0.2 * Math.exp(-(p.x * p.x + p.z * p.z) / 0.35);
    if (!S.secActive && p.y < skinY - 0.02 && !inLens(p.x, p.z, 0.06)) return null;
    const loc = sac.worldToLocal(p.clone()).normalize();
    return { point: p, dir: loc };
  }

  /* ---- 輸入 ---- */
  function down(e, rect) {
    if (e.button === 2) { S.orbit = true; return; }
    S.down = true;
    if (S.phase === 'incise') {
      pointerRay(e, rect);
      const p = new THREE.Vector3();
      if (!ray.ray.intersectPlane(plane, p) || Math.abs(p.x) > 2.2 || Math.abs(p.z) > 1.4) { S.down = false; return; }
      S.A = new THREE.Vector2(p.x, p.z); S.path = [S.A.clone()];
      U.uP0.value.copy(S.A); U.uP1.value.copy(S.A); U.uCut.value = 1;
    } else if (S.phase === 'peel' || S.phase === 'extract') {
      const h = hitFor(e, rect);
      S.lastHit = h ? h.point.clone() : null; S.lastT = e.timeStamp; S.lastMoveT = performance.now(); S.dragY0 = e.clientY; S.dragX0 = e.clientX; S.gripActive = false; S.extractDy = 0; S.speed = 0;
      S.onSac = !!h;
      if (h && S.phase === 'peel') SP.jy.v -= 1.6;   // 戳一下,果凍彈一下
      if (h && S.phase === 'extract') { S.gripActive = true; S.gripDir.copy(h.dir); SP.jy.v -= 1.0; }
    }
  }
  function move(e, rect, dt) {
    if (S.orbit) { S.camAzT = THREE.MathUtils.clamp(S.camAzT + (e.movementX || 0) * 0.006, -1.3, 1.3); return; }
    pointerRay(e, rect);
    if (S.phase === 'incise' && S.down && S.A) {
      const p = new THREE.Vector3();
      if (ray.ray.intersectPlane(plane, p)) { const v = new THREE.Vector2(p.x, p.z); S.path.push(v); U.uP1.value.copy(v); }
    } else if (S.phase === 'peel' || S.phase === 'extract') {
      const h = hitFor(e, rect);
      S.hitDir = h ? h.dir : null; S.hitPoint = h ? h.point : null;
      if (S.down && h && S.lastHit && S.phase === 'peel') {
        const inst = h.point.distanceTo(S.lastHit) / Math.max((e.timeStamp - S.lastT) / 1000, 0.004);
        S.speed = THREE.MathUtils.lerp(S.speed, Math.min(inst, 6), 0.4);
      }
      if (h) { S.lastHit = h.point.clone(); S.lastT = e.timeStamp; S.lastMoveT = performance.now(); } else S.lastHit = null;
      if (S.down && S.phase === 'extract') { S.extractDy = S.dragY0 - e.clientY; S.gripDx = e.clientX - S.dragX0; }
    }
  }
  function up() {
    S.orbit = false;
    if (S.phase === 'incise' && S.down && S.A) finishCut();
    S.down = false; S.lastHit = null; S.speed = 0; S.extractDy = 0; S.gripDx = 0; if (S.phase !== 'extracting') S.gripActive = false;
    U.uCut.value = 0;
  }

  function finishCut() {
    const A = S.A, B = U.uP1.value.clone(), v = B.clone().sub(A), len = v.length();
    U.uCut.value = 0;
    if (len < 0.45) { S.path = []; return; }
    const d = v.clone().normalize();
    // 品質評分
    let dev = 0; S.path.forEach((p) => { const q = p.clone().sub(A); dev = Math.max(dev, Math.abs(q.x * -d.y + q.y * d.x)); });
    const mid = A.clone().add(B).multiplyScalar(0.5), tq = new THREE.Vector2(0, 0).sub(A);
    const tp = THREE.MathUtils.clamp(tq.dot(d), 0, len);
    const pd = tq.sub(d.clone().multiplyScalar(tp)).length();
    const angle = Math.acos(Math.min(1, Math.abs(d.x))) * 180 / Math.PI;
    let stars = 3; if (pd > 0.13) stars--; if (dev > 0.1) stars--; if (angle > 35) stars--;
    S.stars = Math.max(1, stars);
    S.L = Math.min(2.2, len);
    U.uC.value.copy(mid); U.uD.value.copy(d); U.uL.value = S.L;
    U.uHw.value = 0.5 * THREE.MathUtils.clamp(S.L / 1.3, 0.6, 1.15);
    S.cutInfo = { pd, dev, angle }; U.uGuide.value = 0;
    S.aTarget = S.L < 1.0 ? 0.4 : 1; ripple(mid.x, mid.y, 0.028); S.bloodT = 0.35;
    if (S.L < 1.0) { hud.hint('切口太短,再劃長一點'); U.uGuide.value = 1; S.phase = 'incise'; }
    else { S.phase = 'peel'; startSection(); hud.hint('沿著囊壁外圈輕掃,把囊壁和組織分開'); hud.progress(0); hud.integrity(1); S.startT = performance.now(); }
  }

  function startSection() {
    const C = U.uC.value.clone(), d = U.uD.value.clone();
    let nx = -d.y, nz = d.x;
    if (nz < 0) { d.multiplyScalar(-1); nx = -nx; nz = -nz; }     // 法向朝向鏡頭這側
    S.secBasis = { d, n: new THREE.Vector2(nx, nz), C };
    U.uClipN.value.set(nx, nz); U.uClipC.value.copy(C);
    capU.uCapC.value.copy(C); capU.uCapD.value.copy(d);
    capU.uU0.value = -(C.x * d.x + C.y * d.y); capU.uPd.value = -(C.x * nx + C.y * nz);
    cap.matrix.makeBasis(new THREE.Vector3(d.x, 0, d.y), new THREE.Vector3(0, 1, 0), new THREE.Vector3(nx, 0, nz)); cap.matrix.setPosition(C.x, 0, C.y);
    cap.visible = true; veil.visible = true; S.secActive = true; S.sec = 0;
  }

  /* ---- 更新 ---- */
  function freeFrac() { let s = 0; nodes.forEach((n) => (s += 1 - n.adh)); return s / NN; }

  function update(dt, time) {
    U.uTime.value = time;
    if (S.phase === 'idle') return;
    // 切口開啟動畫
    // 切口張開:帶彈性過衝,像有張力的皮膚被拉開
    SP.a.x = SP.a.x; S.a = stepSpring(SP.a, S.aTarget, 70, 7.5, dt);
    U.uA.value = S.a < 0.004 ? 0 : Math.min(S.a, 1.3);
    // 皮膚被按壓:凹陷 + 回彈;切開時泛起漣漪
    const skinTarget = S.phase === 'incise' && S.down ? 1 : 0;
    stepSpring(SP.skinP, skinTarget, 150, 8.5, dt);
    if (skinTarget) pressXY.copy(U.uP1.value);
    U.uPress.value.set(pressXY.x, pressXY.y, SP.skinP.x, 0);
    rip.t += dt;
    U.uRip.value.set(rip.x, rip.z, rip.a * Math.exp(-rip.t * 2.4), rip.t);

    // 輕微視差
    const baseP = new THREE.Vector3(camBase.x + (hud.mx || 0) * 0.12, camBase.y, camBase.z + (hud.my || 0) * 0.06);
    if (S.secActive) {
      S.sec = Math.min(1, S.sec + dt / 1.4);
      const e = S.sec * S.sec * (3 - 2 * S.sec);
      S.camAz += (S.camAzT - S.camAz) * Math.min(1, dt * 6);
      const b = S.secBasis, R = 5.2 * Math.max(1, 1.5 / camera.aspect), el = 0.30;
      const dirH = new THREE.Vector3(b.n.x, 0, b.n.y).multiplyScalar(Math.cos(S.camAz)).add(new THREE.Vector3(b.d.x, 0, b.d.y).multiplyScalar(Math.sin(S.camAz)));
      const look = new THREE.Vector3(0, -0.52, 0);
      const secP = look.clone().add(dirH.multiplyScalar(R * Math.cos(el))).add(new THREE.Vector3(0, R * Math.sin(el), 0));
      camera.position.lerpVectors(baseP, secP, e);
      camera.lookAt(new THREE.Vector3().lerpVectors(camLook, look, e));
      U.uClipO.value = THREE.MathUtils.lerp(4.2, 0, Math.min(1, e * 1.15));
      clipPlane.normal.set(-b.n.x, 0, -b.n.y); clipPlane.constant = b.C.x * b.n.x + b.C.y * b.n.y + U.uClipO.value;
      veilU.uVeil.value = S.phase === 'peel' ? 0 : e;
    } else { camera.position.copy(baseP); camera.lookAt(camLook); }

    const sacCenterWorld = new THREE.Vector3();
    if (S.phase === 'peel' || S.phase === 'extract') {
      let eff = 0, fast = false;
      if (S.phase === 'peel' && S.down && S.hitDir && S.onSac !== false) {
        if (performance.now() - S.lastMoveT > 90) S.speed *= 0.8;
        if (S.speed > 1.8) { fast = true; S.hp -= (S.speed - 1.8) * dt * 0.14; S.flash = 1; SU.uDamage.value = Math.min(1, SU.uDamage.value + dt * 0.8); }
        else {
          const base = S.speed > 0.05 ? 1 : 0.3;
          nodes.forEach((n) => {
            if (n.adh <= 0) return;
            const ang = Math.acos(THREE.MathUtils.clamp(n.dir.dot(S.hitDir), -1, 1));
            if (ang > 0.58) return;
            const allowed = n.dir.y > 0.6 || n.nb.some((j) => nodes[j].adh < 0.35);
            if (!allowed) return;
            n.adh = Math.max(0, n.adh - 0.85 * (1 - ang / 0.58) * dt * base); eff++;
          });
          if (eff) syncNodes();
        }
      }
      // 游標顏色
      SU.uToolC.value.set(...(fast ? [0.95, 0.2, 0.2] : eff ? [0.15, 0.8, 0.45] : [0.92, 0.92, 0.92]), S.hitDir && S.phase === 'peel' ? 1 : 0);
      if (S.hitDir) SU.uToolD.value.set(S.hitDir.x, S.hitDir.y, S.hitDir.z, 0);
      const pTarget = S.hitDir && S.phase === 'peel' ? (S.down ? 1 : 0.15) : 0;
      stepSpring(SP.sacP, pTarget, 170, 9, dt);          // 欠阻尼 → 按下會回彈
      SU.uToolD.value.w = SP.sacP.x;
      // 被按壓時整顆輕輕被推開
      let nxT = 0, nzT = 0;
      if (S.down && S.hitPoint && S.phase === 'peel') {
        const dx = sacGroup.position.x - S.hitPoint.x, dz = sacGroup.position.z - S.hitPoint.z, l = Math.hypot(dx, dz) || 1;
        nxT = (dx / l) * 0.03; nzT = (dz / l) * 0.03;
      }
      stepSpring(SP.nx, nxT, 55, 6, dt); stepSpring(SP.nz, nzT, 55, 6, dt);
      SU.uWob.value = THREE.MathUtils.lerp(SU.uWob.value, fast ? 1 : eff ? 0.3 : 0, 0.2);

      const frac = freeFrac(), prog = Math.min(1, frac / 0.42);
      SU.uLower.value = 1 - prog;
      S.lift += (prog - S.lift) * Math.min(1, dt * 4);
      if (S.phase === 'peel') {
        hud.progress(prog); hud.integrity(Math.max(0, S.hp));
        if (S.hp <= 0) rupture();
        else if (prog >= 1) { S.phase = 'extract'; hud.hint('用鑷子夾住囊袋,向上拉出'); nodes.forEach((n) => (n.adh = Math.min(n.adh, 0.0))); syncNodes(); }
      }
      if (S.phase === 'extract' && S.down && S.onSac && S.extractDy > 70) startExtract();
    }

    // 囊袋位置
    if (S.phase !== 'extracting' && S.phase !== 'done' && S.phase !== 'ruptured') {
      sacGroup.position.set(SAC_BASE.x + SP.nx.x, SAC_BASE.y + 0.56 * easeOut(S.lift), SAC_BASE.z + SP.nz.x);
      const br = 1 + 0.004 * Math.sin(time * 2.2);
      sacGroup.scale.set(br, 1 + (br - 1) * 1.5, br);
    }
    if (S.phase === 'extracting') {
      S.ext.t += dt / 1.15; const k = Math.min(1, S.ext.t), e = easeOut(k);
      sacGroup.position.lerpVectors(S.ext.from, S.ext.to, e); sacGroup.position.y += Math.sin(k * Math.PI) * 0.25;
      sacGroup.rotation.set(0.22 * e, 0.4 * e, -0.2 * e);
      neck.visible = k < 0.25;
      if (k >= 1) { S.phase = 'done'; finish(true); }
    }
    if (S.phase === 'ruptured' || S.rupt > 0) updateRupture(dt);

    // 剖面模式:剝離階段只顯示切面中的囊腫(解析繪製),剝完後才換成完整 3D 囊袋
    {
      const peelSec = S.secActive && S.phase === 'peel';
      if (peelSec !== S.wasPeel) { S.wasPeel = peelSec; sac.visible = !peelSec; if (S.phase !== 'extracting' && S.phase !== 'done') neck.visible = !peelSec; if (!peelSec && S.secActive) { SP.jy.v -= 2.5; ripple(0, 0, 0.02); } }
      capU.uSacOn.value = peelSec ? 1 : 0; capU.uSacP.value.copy(sacGroup.position);
      if (!(S.hitDir && S.phase === 'peel')) capU.uHitUV.value.set(-9, -9);
    }
    // 鑷子夾持:夾住處被拉長;放開會彈回
    {
      const hold = S.gripActive || S.phase === 'extracting';
      let tx = 0, ty = 0, tz = 0;
      if (S.phase === 'extracting') { tx = 0.3; ty = 1.1; tz = 0.5; }
      else if (S.gripActive) {
        tx = THREE.MathUtils.clamp(S.gripDx * 0.0042, -1, 1) / SAC_SCALE.x * 0.8;
        ty = THREE.MathUtils.clamp(S.extractDy * 0.0048, -0.3, 1.2) / SAC_SCALE.y * 0.8;
        tz = THREE.MathUtils.clamp(S.extractDy * 0.0016, -0.2, 0.5) / SAC_SCALE.z * 0.8;
      }
      stepSpring(SP.gx, tx, 42, 5.5, dt); stepSpring(SP.gy, ty, 42, 5.5, dt); stepSpring(SP.gz, tz, 42, 5.5, dt);
      stepSpring(SP.gw, hold ? 1 : 0, 40, 9, dt);
      SU.uGrip.value.set(S.gripDir.x, S.gripDir.y, S.gripDir.z, Math.max(0, SP.gw.x));
      SU.uGripP.value.set(SP.gx.x, SP.gy.x, SP.gz.x);
      // 鑷子位置
      let target = null, open = 0.16;
      if ((S.phase === 'extract' || S.phase === 'extracting')) {
        if (hold) { target = sac.localToWorld(S.gripDir.clone().add(SU.uGripP.value)); open = 0.0; }
        else if (S.hitPoint && S.phase === 'extract') target = S.hitPoint;
      }
      forceps.visible = !!target && S.phase !== 'done';
      if (target) { forceps.position.copy(target); setForcepsOpen(open); }
      if (S.phase === 'peel' || S.phase === 'incise') forceps.visible = false;
    }
    // 血色隨手術進行逐漸加深
    U.uBlood.value += (S.bloodT - U.uBlood.value) * Math.min(1, dt * 1.5);
    // 果凍慣性:依囊袋移動速度產生拖尾與晃動
    {
      const vel = sacGroup.position.clone().sub(prevPos).divideScalar(Math.max(dt, 1e-3)); prevPos.copy(sacGroup.position);
      const lim = (v) => THREE.MathUtils.clamp(v, -4, 4);
      stepSpring(SP.jx, -lim(vel.x) * 0.05 / SAC_SCALE.x, 85, 4.2, dt);
      stepSpring(SP.jy, -lim(vel.y) * 0.05 / SAC_SCALE.y, 85, 4.2, dt);
      stepSpring(SP.jz, -lim(vel.z) * 0.05 / SAC_SCALE.z, 85, 4.2, dt);
      SU.uJelly.value.set(SP.jx.x, SP.jy.x, SP.jz.x);
    }
    updateStrands();
    updateParticles(dt);
  }
  const easeOut = (t) => 1 - Math.pow(1 - t, 2.2);

  function updateStrands() {
    const arr = strandGeo.attributes.position.array;
    sacGroup.updateMatrixWorld(true);
    let k = 0;
    nodes.forEach((n, i) => {
      for (let m = 0; m < 3; m++, k++) {
        const jit = strandRand[k], dirJ = n.dir.clone().add(new THREE.Vector3(jit[0], jit[1], jit[2]).multiplyScalar(0.28)).normalize();
        const a = dirJ.clone().multiply(SAC_SCALE).applyMatrix4(sacGroup.matrixWorld);
        const b = dirJ.clone().multiplyScalar(0.585).add(SAC_BASE);
        const t = Math.max(0, n.adh - 0.04);
        const e = a.clone().lerp(b, t);
        arr.set([a.x, a.y, a.z, e.x, e.y, e.z], k * 6);
      }
    });
    strandGeo.attributes.position.needsUpdate = true;
    strands.visible = (S.phase === 'peel' && !S.secActive) || S.phase === 'extract' || S.phase === 'incise';
  }

  function startExtract() {
    S.phase = 'extracting'; hud.hint(''); hud.progress(null);
    S.ext = { t: 0, from: sacGroup.position.clone(), to: new THREE.Vector3(0.15, 1.0, 0.7) };
    SU.uToolC.value.w = 0; SU.uToolD.value.w = 0; strands.visible = false;
    S.bloodT = 0.8; ripple(0, 0, 0.035); SP.jy.v += 2.5;
  }
  function finish(ok) {
    hud.hint(''); hud.integrity(null);
    onResult({ ok, hp: Math.max(0, S.hp), stars: S.stars, time: (performance.now() - S.startT) / 1000, cut: S.cutInfo });
  }
  function rupture() {
    S.phase = 'ruptured'; S.rupt = 0.001; hud.hint('');
    const p = S.hitPoint || sacGroup.position;
    for (let i = 0; i < PN; i++) {
      pPos.set([p.x, p.y + 0.05, p.z], i * 3);
      const a = Math.random() * Math.PI * 2, sp = 0.4 + Math.random() * 1.3;
      pVel.set([Math.cos(a) * sp, 1.2 + Math.random() * 1.8, Math.sin(a) * sp], i * 3);
    }
    pts.visible = true; S.bloodT = 0.6; SU.uDamage.value = 1; ripple(p.x, p.z, 0.03); SP.jy.v += 3;
    setTimeout(() => { hud.progress(null); finish(false); }, 1400);
  }
  function updateRupture(dt) {
    S.rupt = Math.min(1, S.rupt + dt / 0.7);
    const k = easeOut(S.rupt);
    sacGroup.scale.set(1 + 0.12 * k, 1 - 0.35 * k, 1 + 0.12 * k);
    sacGroup.position.y = SAC_BASE.y + 0.56 * easeOut(S.lift) - 0.1 * k;
  }
  function updateParticles(dt) {
    if (!pts.visible) return;
    for (let i = 0; i < PN; i++) {
      pVel[i * 3 + 1] -= 3.2 * dt;
      pPos[i * 3] += pVel[i * 3] * dt; pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt; pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
      const sy = 0.2 * Math.exp(-(pPos[i * 3] ** 2 + pPos[i * 3 + 2] ** 2) / 0.35) + 0.01;
      if (pPos[i * 3 + 1] < sy && !inLens(pPos[i * 3], pPos[i * 3 + 2], 0.02)) { pPos[i * 3 + 1] = sy; pVel[i * 3] *= 0.2; pVel[i * 3 + 1] = 0; pVel[i * 3 + 2] *= 0.2; }
      else if (pPos[i * 3 + 1] < -1.2) { pPos[i * 3 + 1] = -1.2; pVel.fill(0, i * 3, i * 3 + 3); }
    }
    pGeo.attributes.position.needsUpdate = true;
  }

  function resize(w, h) {
    camera.aspect = w / h;
    camBase.set(0, 3.9, 3.3); camBase.multiplyScalar(Math.max(1, 1.55 / camera.aspect));
    camera.updateProjectionMatrix();
  }

  return {
    scene, camera, reset, update, resize, down, move, up, state: S, uniforms: U, nodes,
    set onResult(f) { onResult = f; },
    debug: { freeFrac, sac, sacGroup, startExtract, rupture },
  };
}
