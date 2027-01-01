# Third-Party Notices — @mailwoman/platform-node

`@mailwoman/platform-node` is distributed under the MIT License (see [`LICENSE`](./LICENSE)).
The full project-wide notices list is at
<https://github.com/sister-software/mailwoman/blob/main/THIRD_PARTY_NOTICES.md>.

## Code

**deflate64** — MIT. `wasm/deflate64.wasm` compiles the
[deflate64](https://github.com/anatawa12/deflate64-rs) crate, version 0.1.12, through the adapter in
`crates/deflate64-wasm`. `lib/fs/deflate64.ts` uses it to inflate zip members compressed with method 9.
The crate ports the managed Deflate64 inflater of .NET's `System.IO.Compression`. Its notice:

> The MIT License (MIT)
>
> Copyright (c) .NET Foundation and Contributors
> Copyright (c) anatawa12 2023
>
> All rights reserved.
>
> Permission is hereby granted, free of charge, to any person obtaining a copy of this software
> and associated documentation files (the "Software"), to deal in the Software without
> restriction, including without limitation the rights to use, copy, modify, merge, publish,
> distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
> Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or
> substantial portions of the Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING
> BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
> NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
> DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
> OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
