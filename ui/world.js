// The ground of the two digital lands, painted by the graphics card. Each deck colour has its own land:
// red lava field, blue sea, yellow temple floor, green meadow, black machine deck, purple haunted stone, white snow.
const LANDS = ['red', 'blue', 'yellow', 'green', 'black', 'purple', 'white'];
const VS = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';
const FS = `precision highp float;
uniform vec2 R;uniform float T,S,A,B,K,M;
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
vec2 h2(vec2 p){float n=h1(p);return vec2(n,h1(p+n+7.1));}
float ns(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+vec2(1,1)),f.x),f.y);}
float fb(vec2 p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*ns(p);p=p*2.03+vec2(3.1,1.7);a*=.5;}return s;}
vec3 vo(vec2 p,float w){vec2 n=floor(p),f=fract(p),mg,mr;float d=8.;vec2 id=vec2(0);
 for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 g=vec2(i,j),o=h2(n+g);o=.5+.42*sin(w+6.28*o);vec2 r=g+o-f;float q=dot(r,r);if(q<d){d=q;mr=r;mg=g;id=n+g;}}
 float e=8.;for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){vec2 g=mg+vec2(i,j),o=h2(n+g);o=.5+.42*sin(w+6.28*o);vec2 r=g+o-f;if(dot(mr-r,mr-r)>.0001)e=min(e,dot(.5*(mr+r),normalize(r-mr)));}
 return vec3(e,h1(id),d);}
vec3 land(float c,vec2 p){
 float n=fb(p*1.3),f=fb(p*5.);
 if(c<.5){vec3 v=vo(p*.9+n*.5,0.);float s=v.x;vec3 k=mix(vec3(.16,.05,.06),vec3(.46,.16,.13),v.y*.5+f*.6)*(.55+smoothstep(0.,.2,s)*.6);
  float g=smoothstep(.085,0.,s)*(.55+.6*ns(p*2.+T*.35));return k+vec3(1.,.36,.06)*g*1.25+vec3(.9,.16,.03)*smoothstep(.3,0.,s)*.28;}
 if(c<1.5){vec3 v=vo(p*1.25+vec2(n,f)*.5,T*.55),w=vo(p*2.3-n,T*.4+2.);float z=pow(1.-smoothstep(0.,.34,v.x),3.),y=pow(1.-smoothstep(0.,.3,w.x),3.);
  return mix(vec3(.02,.14,.38),vec3(.05,.42,.72),n*1.1)+vec3(.3,.72,.9)*(z*.42+y*.2);}
 if(c<2.5){vec2 q=p*.8,i=floor(q+.5),g=abs(fract(q+.5)-.5);float e=.5-max(g.x,g.y),ve=abs(fb(p*2.4+h1(i)*9.)-.5);
  vec3 k=mix(vec3(.74,.6,.36),vec3(1.,.93,.74),h1(i)*.5+f*.7);k*=.78+.22*smoothstep(0.,.035,ve);k=mix(vec3(.42,.24,.06),k,smoothstep(.012,.04,e));
  float di=abs(abs(g.x+g.y-.33));k=mix(k,vec3(1.,.9,.55),smoothstep(.016,.004,di)*.7);return k*.86;}
 if(c<3.5){float b=fb(p*vec2(16.,7.)),l=smoothstep(.38,.72,fb(p*.9+vec2(T*.03,0.)));vec3 k=mix(vec3(.03,.2,.1),vec3(.18,.5,.17),b*.75+n*.4);
  vec3 v=vo(p*3.2,0.);k=mix(k,vec3(.95,.95,.6),step(.93,v.y)*smoothstep(.016,.004,v.z));return k*(.68+.75*l)+vec3(.2,.24,.02)*l*.5;}
 if(c<4.5){vec2 q=p*vec2(.9,1.1),i=floor(q);q.x+=mod(i.y,2.)*.5;i=floor(q);vec2 g=fract(q);float e=min(min(g.x,1.-g.x),min(g.y,1.-g.y));vec3 k=mix(vec3(.13,.16,.22),vec3(.31,.36,.45),h1(i)*.6+f*.45);
  k*=.6+.4*smoothstep(.01,.05,e);k+=smoothstep(.05,.07,e)*smoothstep(.1,.08,e)*.06;vec2 b=min(g,1.-g);k+=.12*smoothstep(.022,.014,length(b-.1));
  float u=step(.55,h1(i+3.)),y=abs(g.y-.3-.4*h1(i));k+=u*smoothstep(.014,.004,y)*vec3(.15,.75,.95)*(.3+.9*pow(fract(g.x*.5+i.x*.5-T*.22+h1(i.yy)),6.));return k;}
 if(c<5.5){vec3 v=vo(p*1.05+f*.16,0.);vec3 k=mix(vec3(.13,.07,.22),vec3(.34,.2,.5),v.y*.55+f*.5)*(.5+.6*smoothstep(0.,.1,v.x));k+=vec3(.5,.14,.95)*smoothstep(.06,0.,v.x)*(.25+.5*ns(p+T*.25));
  float m=fb(p*.8+vec2(T*.07,T*.03));return mix(k,vec3(.45,.3,.72),smoothstep(.45,.85,m)*.55);}
 return mix(vec3(.5,.6,.76),vec3(.9,.95,1.),n*.6+f*.45);}
vec3 glow(float c){return c<.5?vec3(1.,.42,.16):c<1.5?vec3(.3,.78,1.):c<2.5?vec3(1.,.85,.35):c<3.5?vec3(.55,1.,.45):c<4.5?vec3(.45,.85,1.):c<5.5?vec3(.75,.42,1.):vec3(.85,.94,1.);}
void main(){
 vec2 u=vec2(gl_FragCoord.x,R.y-gl_FragCoord.y)/R;float a=R.x/R.y;
 float z=1./(u.y*.62+.5);vec2 p=vec2((u.x-.5)*a*z*3.1,-z*6.2);
 vec2 q=vec2(u.x*a,u.y)*34.;vec2 ce=floor(q);float j=(h1(ce)-.5)*.13*smoothstep(.3,0.,abs(u.y-S));float w=step(S,u.y+j);
 float c=mix(A,B,w);vec3 k=land(c,p+w*17.);if(w<.5)k*=mix(1.,.62,M);
 vec3 gl=glow(c);
 float cy=w<.5?S*.53:S+(K-S)*.5;float hz=1./(cy*.62+.5);vec2 o=(p-vec2(0.,-hz*6.2))*vec2(.62,.9);float d=length(o),an=atan(o.y,o.x);
 float r=smoothstep(.03,0.,abs(d-1.5))+.6*smoothstep(.02,0.,abs(d-1.36))+.45*smoothstep(.09,.07,abs(d-1.72))*step(.45,fract(an*7.64+T*.03))+.35*smoothstep(.02,0.,abs(d-.72));
 k=mix(k,k*.72,smoothstep(1.62,1.45,d)*.6);k+=gl*r*.34;
 vec2 gq=abs(fract(p*.5+.5)-.5);k+=gl*.05*smoothstep(.016,.0,min(gq.x,gq.y));
 k+=gl*exp(-abs(u.y-S)*a*13.)*.34;
 k*=.74+.46*smoothstep(0.,.5,u.y+.12)*(1.-.35*smoothstep(.72,1.05,u.y));
 k*=1.-.42*pow(abs(u.x-.5)*2.,3.);
 for(int n=0;n<3;n++){float f=float(n);vec2 m=vec2(u.x*a,u.y+T*(.012+.008*f))*(9.+5.*f);vec2 i=floor(m);float s=h1(i+f*31.);if(s>.9){vec2 g=abs(fract(m)-h2(i)*.6-.2);float b=.045+.05*h1(i+9.);k+=gl*step(max(g.x,g.y),b)*(.35+.35*sin(T*1.4+s*90.));}}
 gl_FragColor=vec4(pow(max(k,0.),vec3(.92)),1.);}`;
let gl, U, set = { a: 0, b: 1 }, live = false, raf = 0, last = 0, cv;
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
function paint(t) {
  const box = cv.parentElement.getBoundingClientRect(), mid = document.getElementById('mid').getBoundingClientRect(), hand = document.getElementById('hand').getBoundingClientRect();
  if (!box.width || !box.height) return;
  const q = live ? Math.min(.75, 900 / box.width) : Math.min(1.5, devicePixelRatio || 1), w = Math.round(box.width * q), h = Math.round(box.height * q);
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; gl.viewport(0, 0, w, h); }
  gl.uniform2f(U.R, w, h); gl.uniform1f(U.T, t); gl.uniform1f(U.S, (mid.y + mid.height / 2 - box.y) / box.height); gl.uniform1f(U.K, (hand.y - box.y) / box.height);
  gl.uniform1f(U.A, set.a); gl.uniform1f(U.B, set.b); gl.uniform1f(U.M, set.a === set.b ? 1 : 0);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
}
function loop(t) { raf = requestAnimationFrame(loop); if (document.hidden || t - last < 48) return; last = t; paint(20 + t / 1000); }
let known;                    // whether this graphics card draws the land easily, measured once
export function world(opp, me) {
  const was = set; set = { a: LANDS.indexOf(opp), b: LANDS.indexOf(me) };
  if (!cv) {
    cv = document.getElementById('world'); gl = cv.getContext('webgl', { antialias: false, powerPreference: 'low-power' });
    if (!gl) return;                                     // the style sheet has plain colours underneath
    const pr = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) { console.warn('land', gl.getShaderInfoLog(x)); gl = null; cv.remove(); return; } gl.attachShader(pr, x); }
    gl.linkProgram(pr); gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.bindAttribLocation(pr, 0, 'a'); gl.vertexAttribPointer(gl.getAttribLocation(pr, 'a'), 2, gl.FLOAT, false, 0, 0); gl.enableVertexAttribArray(gl.getAttribLocation(pr, 'a'));
    U = Object.fromEntries([...'RTSABKM'].map(n => [n, gl.getUniformLocation(pr, n)]));
    addEventListener('resize', () => gl && paint(20));
    cv.addEventListener('webglcontextlost', () => { cancelAnimationFrame(raf); gl = null; });
  }
  if (!gl) return;
  // The land only moves where the graphics card draws it easily; elsewhere it stays a still picture.
  const px = new Uint8Array(4), time = () => { const t = performance.now(); paint(20); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); return performance.now() - t; };
  if (known !== undefined) { if (!live && (was.a !== set.a || was.b !== set.b)) paint(20); return; }
  cancelAnimationFrame(raf); live = !calm; time(); live = !calm && Math.min(time(), time()) < 7; known = live;
  if (live) raf = requestAnimationFrame(loop); else paint(20);
}
