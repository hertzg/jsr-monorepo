# Changelog

## [1.0.0](https://github.com/hertzg/jsr-monorepo/compare/@hertzg/routeros-api-v0.1.2...@hertzg/routeros-api-v1.0.0) (2026-12-18)


### ⚠ BREAKING CHANGES

* **@hertzg/routeros-api:** Reply gains an UnknownReply member with type "unknown", so an exhaustive switch on reply.type needs an "unknown" case. parseReply no longer throws on an unknown `!` word, and its error for a first word that is not a reply word now reads "Not a reply word: <word>".
* **@hertzg/routeros-api:** Reply gains an EmptyReply member with type "empty". An exhaustive switch on reply.type needs an "empty" case.

### Bug Fixes

* **@hertzg/routeros-api:** fail only the send an unknown reply belongs to ([a891796](https://github.com/hertzg/jsr-monorepo/commit/a891796697ec7a02148dfea3094162645338a8f7))
* **@hertzg/routeros-api:** parse the !empty reply ([d2b90b3](https://github.com/hertzg/jsr-monorepo/commit/d2b90b3be165795a642586aabfdec15102236d55))
* **@hertzg/routeros-api:** reject sends when the router ends the connection ([ab0753f](https://github.com/hertzg/jsr-monorepo/commit/ab0753f9eebeff9ccf97e9c378830a9698c12741))
* **@hertzg/routeros-api:** stop a broken connection from ending the process ([f0cdf84](https://github.com/hertzg/jsr-monorepo/commit/f0cdf84a3a194bfdd5a8bf129300a415c800a0b4))
* add keywords and a short README to every npm package ([#328](https://github.com/hertzg/jsr-monorepo/issues/328)) ([0a13fdb](https://github.com/hertzg/jsr-monorepo/commit/0a13fdb8e7414c5e4dec37217515f229af8fc2bb))
