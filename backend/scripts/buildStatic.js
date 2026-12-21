const fs = require('node:fs');
fs.cpSync('frontend', 'public', {recursive:true});
fs.cpSync('images', 'public/images', {recursive:true});
