const fs = require('node:fs')
const file = '/out/posts.json'
const posts = new Set()
function save() { fs.writeFileSync(file, JSON.stringify([...posts])) }
save()
require('node:http').createServer((req,res) => {
  const key = req.url.slice(1)
  if (req.method === 'DELETE') {
    posts.delete(key)
    save()
    return res.end()
  }
  if (key === 'draft' || key === 'previous') {
    posts.add(key)
    save()
    res.setHeader("Content-Type", "text/html")
    return res.end('<main>' + key + '</main>')
  }
  res.end('ready')
}).listen(3888,'127.0.0.1')
