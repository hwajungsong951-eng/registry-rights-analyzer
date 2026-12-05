/*__COMPAT_START__*/
// Chrome 100 등 구형 브라우저 호환 폴리필. pdf.js legacy 빌드가 요구하는 최신 API만 채운다.
// 이 블록은 빌드 검사에서 예외 구간으로 표시된다(빌드가 이 주석을 찾는다).
// 주의: 프로토타입에 추가하는 메서드는 enumerable=false 여야 한다(pdf.js가 for...in 오염을 검사).
(function () {
  var G = typeof globalThis !== 'undefined' ? globalThis : self;
  function defines(obj, name, value) {
    if (!obj || name in obj) return;
    Object.defineProperty(obj, name, {
      value: value,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }

  if (typeof Promise !== 'undefined') {
    defines(Promise, 'withResolvers', function withResolvers() {
      var resolve;
      var reject;
      var promise = new Promise(function (res, rej) {
        resolve = res;
        reject = rej;
      });
      return { promise: promise, resolve: resolve, reject: reject };
    });
    defines(Promise, 'try', function tryFn(fn) {
      var args = Array.prototype.slice.call(arguments, 1);
      return new Promise(function (resolve) {
        resolve(fn.apply(null, args));
      });
    });
  }

  if (typeof URL !== 'undefined') {
    defines(URL, 'parse', function parse(url, base) {
      try {
        return new URL(url, base);
      } catch {
        return null;
      }
    });
    defines(URL, 'canParse', function canParse(url, base) {
      try {
        new URL(url, base);
        return true;
      } catch {
        return false;
      }
    });
  }

  if (typeof Uint8Array !== 'undefined') {
    defines(Uint8Array, 'fromBase64', function fromBase64(input, options) {
      var text = String(input);
      var alphabet = options && options.alphabet;
      if (alphabet === 'base64url') {
        text = text.replace(/-/g, '+').replace(/_/g, '/');
      }
      text = text.replace(/=+$/, '');
      while (text.length % 4 !== 0) text += '=';
      var binary = atob(text);
      var bytes = new Uint8Array(binary.length);
      for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return bytes;
    });
    defines(Uint8Array.prototype, 'toBase64', function toBase64(options) {
      var binary = '';
      for (var i = 0; i < this.length; i += 1) binary += String.fromCharCode(this[i]);
      var text = btoa(binary);
      if (options && options.alphabet === 'base64url') {
        text = text.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      }
      return text;
    });
    defines(Uint8Array, 'fromHex', function fromHex(input) {
      var text = String(input);
      var bytes = new Uint8Array(text.length / 2);
      for (var i = 0; i < bytes.length; i += 1) {
        bytes[i] = parseInt(text.slice(i * 2, i * 2 + 2), 16);
      }
      return bytes;
    });
    defines(Uint8Array.prototype, 'toHex', function toHex() {
      var out = '';
      for (var i = 0; i < this.length; i += 1) out += this[i].toString(16).padStart(2, '0');
      return out;
    });
    defines(Uint8Array.prototype, 'setFromHex', function setFromHex(input) {
      var bytes = Uint8Array.fromHex(input);
      var count = Math.min(bytes.length, this.length);
      this.set(bytes.subarray(0, count));
      return { read: count, written: count };
    });
  }

  if (typeof Array !== 'undefined') {
    defines(Array.prototype, 'toSpliced', function toSpliced(start, deleteCount) {
      var copy = this.slice();
      copy.splice.apply(copy, arguments);
      return copy;
    });
    defines(Array.prototype, 'toSorted', function toSorted(compareFn) {
      return this.slice().sort(compareFn);
    });
    defines(Array.prototype, 'toReversed', function toReversed() {
      return this.slice().reverse();
    });
  }

  if (typeof Math !== 'undefined') {
    defines(Math, 'sumPrecise', function sumPrecise(values) {
      var total = 0;
      for (var value of values) total += value;
      return total;
    });
  }
})();
/*__COMPAT_END__*/
