// Fixed-point decimal arithmetic (8 decimal internal scale) for deterministic money/rate calculations.
const SCALE = 100000000n;
class Decimal {
  constructor(v=0){ if(v instanceof Decimal){this.n=v.n;return;} const s=String(v??0); const neg=s.startsWith('-'); const x=neg?s.slice(1):s; const [a='0',b='']=x.split('.'); this.n=(BigInt(a||'0')*SCALE+BigInt((b+'00000000').slice(0,8)))*(neg?-1n:1n); }
  static set(){} static get ROUND_HALF_UP(){return 0} static get ROUND_UP(){return 1} static get ROUND_DOWN(){return 2}
  plus(v){return Decimal.raw(this.n+new Decimal(v).n)} minus(v){return Decimal.raw(this.n-new Decimal(v).n)}
  mul(v){return Decimal.raw((this.n*new Decimal(v).n)/SCALE)} div(v){const d=new Decimal(v).n;if(d===0n)throw Error('Division by zero');return Decimal.raw((this.n*SCALE)/d)}
  eq(v){return this.n===new Decimal(v).n} gt(v){return this.n>new Decimal(v).n}
  toDecimalPlaces(dp=2,mode=0){const unit=10n**BigInt(8-dp);let q=this.n/unit,r=this.n%unit;if(r!==0n){const abs=r<0n?-r:r;const sign=this.n<0n?-1n:1n;if(mode===1)q+=sign;else if(mode===0&&abs*2n>=unit)q+=sign;}return Decimal.raw(q*unit)}
  toFixed(dp=2){const neg=this.n<0n;let n=neg?-this.n:this.n;const whole=n/SCALE;const frac=(n%SCALE).toString().padStart(8,'0').slice(0,dp);return `${neg?'-':''}${whole}${dp?'.'+frac:''}`}
  toString(){return this.toFixed(8).replace(/\.?(0+)$/,'')}
  static raw(n){const d=Object.create(Decimal.prototype);d.n=n;return d} static max(a,b){a=new Decimal(a);b=new Decimal(b);return a.n>=b.n?a:b} static min(a,b){a=new Decimal(a);b=new Decimal(b);return a.n<=b.n?a:b}
}
module.exports=Decimal;
