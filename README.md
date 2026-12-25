# LudoNova

## Chalane ka tarika
    npm install
    ADMIN_PASS="apna-strong-password" npm start
Game: http://localhost:3000   Admin: http://localhost:3000/admin
ADMIN_PASS na dein to pehli baar ek random password terminal mein dikhega.

## Upload karte waqt
- Poora folder upload karein (sirf server.js nahi). Ab sirf `express` chahiye.
- Data `data.json` aur `uploads/` mein rehta hai. Hosting par permanent disk zaroori hai (DATA_DIR se folder set hota hai), warna restart par data ud jayega.
- HTTPS par hi chalayein.

## Purana data
- LIVE karne se pehle data.json ki copy rakhein.
- Agar kisi user ka asli paisa (deposit/winning balance) pending hai to PEHLE use lautayein. Naya code cash balance hata deta hai.
- Purane users login kar payenge; sabko 500 free coins milenge.

## Abhi baaki / simple rakha gaya
- Ads sirf test placeholder hain (admin se ON/OFF). Asli ad network (AdSense / AdMob) account ke baad jodna hoga. Tab tak OFF rakhein, warna users free mein coins le sakte hain.
- Skins code se draw hoti hain (colour, pawn shape, animation, sound); ChatGPT wali photo jaisi 3D art nahi.
- Music aur language setting nahi hai.
- Purane app ke deposit/withdrawal sub-admin, chat mein photo, aur custom sound upload hata diye gaye.
