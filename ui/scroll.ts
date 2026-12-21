export class Scroll {
  top = 0;
  follow = true;
  max = 0;
  layout(lines: number, height: number) {
    this.max = Math.max(0, lines - height);
    this.top = this.follow ? this.max : Math.min(this.top, this.max);
  }
  move(n: number) {
    this.top = Math.max(0, Math.min(this.max, this.top + n));
    this.follow = this.top === this.max;
  }
}
