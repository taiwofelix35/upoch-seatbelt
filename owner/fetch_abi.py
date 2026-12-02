import json, sys, urllib.request
URL = None
with open("owner/abi-raw.json") as r:
    d = json.load(r)
abi = json.loads(d["result"]) if isinstance(d.get("result"), str) else d.get("result")
assert isinstance(abi, list), d
json.dump(abi, open("src/ledger-abi.json", "w"), indent=1)
print("functions:")
for it in abi:
    if it.get("type") == "function":
        ins = ", ".join("%s %s" % (i.get("type"), i.get("name", "")) for i in it.get("inputs", []))
        print("  %s(%s) %s" % (it["name"], ins, it.get("stateMutability", "")))
print("events:")
for it in abi:
    if it.get("type") == "event":
        print("  %s(%s)" % (it["name"], ", ".join("%s %s" % (i.get("type"), i.get("name", "")) for i in it.get("inputs", []))))
