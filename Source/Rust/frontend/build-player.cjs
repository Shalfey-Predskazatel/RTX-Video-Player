require('esbuild').buildSync({entryPoints:['../player/player.jsx'],bundle:true,minify:true,nodePaths:[process.cwd()+'/node_modules'],outfile:'../player/ui/player.js'})
