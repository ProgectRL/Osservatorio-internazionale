import urllib.request, urllib.parse, json, time
UA="Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36"
titles=["Why the Ukraine peace talks keep stalling","China's new export controls on rare earths explained","The Sahel after Wagner: what comes next"]*10
def gtx(texts):
    q="\n".join(texts)
    u="https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=it&dt=t&q="+urllib.parse.quote(q)
    r=urllib.request.urlopen(urllib.request.Request(u,headers={"User-Agent":UA}),timeout=20)
    d=json.load(r); return "".join(x[0] for x in d[0])
for i in range(25):
    try:
        t=gtx(titles[:10]); print(i,"gtx ok",t.count("\n")+1, t[:80].replace("\n"," | "))
    except Exception as e: print(i,"gtx ERR",e)
    time.sleep(0.3)
# POST variant with long text
try:
    data=urllib.parse.urlencode({"q":"\n".join(titles*3)}).encode()
    r=urllib.request.urlopen(urllib.request.Request("https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=it&dt=t",data=data,headers={"User-Agent":UA}),timeout=20)
    d=json.load(r); print("POST ok", len("".join(x[0] for x in d[0])))
except Exception as e: print("POST ERR",e)
for i in range(3):
    try:
        r=urllib.request.urlopen("https://api.mymemory.translated.net/get?langpair=en|it&q="+urllib.parse.quote(titles[i]),timeout=20)
        d=json.load(r); print("mymemory",d.get("responseStatus"),d["responseData"]["translatedText"][:60], d.get("quotaFinished"))
    except Exception as e: print("mymemory ERR",e)
try:
    from deep_translator import GoogleTranslator
except Exception: pass
