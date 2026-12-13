const {test}=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const read=path=>readFileSync(require.resolve("../"+path));
test("offline logo and opaque Xcode universal icon",()=>{
    const icons="ios/App/App/Assets.xcassets/AppIcon.appiconset/";
    const catalog=JSON.parse(read(icons+"Contents.json"));
    const master=catalog.images.find(i=>i.size==="1024x1024" && i.platform==="ios");
    for(const [file,size] of [[icons+master.filename,1024],["logo.png",96]]) {
        const png=read(file);
        assert.equal(png.readUInt32BE(16),size);
        assert.equal(png.readUInt32BE(20),size);
        assert.equal(png[25],2); // RGB, no alpha
    }
    assert.match(read("index.html").toString(),/rel="icon".*logo.png/);
    assert.match(read("scripts/build.mjs").toString(),/logo.png/);
});
