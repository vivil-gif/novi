import type { Adjust } from '../shared/types'
import { buildLut, sharpAmount } from '../shared/adjust'

const VS = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv = vec2(p.x, 1. - p.y); gl_Position = vec4(p * 2. - 1., 0., 1.); }`
// The color cube is the one the exporter uses, so what is shown is what gets saved.
const FS = `#version 300 es
precision highp float; precision highp sampler3D;
in vec2 uv; out vec4 o; uniform sampler2D img; uniform sampler3D lut; uniform vec2 px; uniform float k;
void main(){
  vec4 c = texture(img, uv); vec3 v = c.rgb;
  if (k != 0.) {
    vec3 b = v * .25;
    b += (texture(img, uv + vec2(px.x, 0.)).rgb + texture(img, uv - vec2(px.x, 0.)).rgb + texture(img, uv + vec2(0., px.y)).rgb + texture(img, uv - vec2(0., px.y)).rgb) * .125;
    b += (texture(img, uv + px).rgb + texture(img, uv - px).rgb + texture(img, uv + vec2(px.x, -px.y)).rgb + texture(img, uv + vec2(-px.x, px.y)).rgb) * .0625;
    v = clamp(v + k * (v - b), 0., 1.);
  }
  o = vec4(texture(lut, v * (32. / 33.) + .5 / 33.).rgb * c.a, c.a);
}`

export class Preview {
  private gl: WebGL2RenderingContext
  private u: Record<string, WebGLUniformLocation | null> = {}
  private k = 0
  constructor(private canvas: HTMLCanvasElement) {
    const gl = (this.gl = canvas.getContext('webgl2', { premultipliedAlpha: true, preserveDrawingBuffer: true })!)
    if (!gl) throw new Error('Live preview needs WebGL 2, which is turned off on this PC. Export still works.')
    const prog = gl.createProgram()!
    for (const [t, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]] as const) { const sh = gl.createShader(t)!; gl.shaderSource(sh, s); gl.compileShader(sh); gl.attachShader(prog, sh) }
    gl.linkProgram(prog); gl.useProgram(prog)
    for (const n of ['img', 'lut', 'px', 'k']) this.u[n] = gl.getUniformLocation(prog, n)
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0); gl.bindAttribLocation(prog, 0, 'p'); gl.vertexAttribPointer(gl.getAttribLocation(prog, 'p'), 2, gl.FLOAT, false, 0, 0)
    for (const [unit, type] of [[0, gl.TEXTURE_2D], [1, gl.TEXTURE_3D]] as const) {
      gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(type, gl.createTexture())
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(type, p, gl.LINEAR)
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(type, p, gl.CLAMP_TO_EDGE)
    }
    gl.uniform1i(this.u.img, 0); gl.uniform1i(this.u.lut, 1)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
  }
  adjust(a: Adjust) {
    const gl = this.gl, t = buildLut(a), rgba = new Uint8Array((t.length / 3) * 4)
    for (let i = 0, j = 0; i < t.length; i += 3, j += 4) { rgba[j] = t[i] * 255 + .5; rgba[j + 1] = t[i + 1] * 255 + .5; rgba[j + 2] = t[i + 2] * 255 + .5; rgba[j + 3] = 255 }
    gl.activeTexture(gl.TEXTURE1); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, 33, 33, 33, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba)
    this.k = sharpAmount(a)
  }
  source(s: HTMLImageElement | HTMLVideoElement) {
    const w = 'videoWidth' in s ? s.videoWidth : s.naturalWidth, h = 'videoHeight' in s ? s.videoHeight : s.naturalHeight
    if (!w) return
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h }
    this.gl.activeTexture(this.gl.TEXTURE0)
    this.gl.texImage2D(this.gl.TEXTURE_2D, 0, this.gl.RGBA, this.gl.RGBA, this.gl.UNSIGNED_BYTE, s)
  }
  draw() {
    const { gl, canvas } = this
    gl.viewport(0, 0, canvas.width, canvas.height); gl.uniform2f(this.u.px, 1 / canvas.width, 1 / canvas.height); gl.uniform1f(this.u.k, this.k)
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }
}
