# Asset logo sources

Logos identify the company or fund issuer behind each Robinhood stock or ETF token (nominative use). They are trademarks of their owners; the tokens are issued by Robinhood. Files are normalised for a circle: trimmed, centred with optical padding, re-encoded from pixels (PNG, 96 by 96, no metadata) or rebuilt as a single-path SVG (Simple Icons). Nothing here is loaded from a third party at runtime.

Robinhood's own token logo URLs (cdn.robinhood.com/ncw_assets/logos, also returned by HoodScan) were checked on 2026-12-02 and all serve the same generic Robinhood feather image, so they are not used.

ETFs show their issuer's mark (State Street for SPDR funds, Invesco, iShares, Vanguard, Schwab, T. Rowe Price, United States Commodity Funds). Tickers marked "designed fallback" have no logo that reads at 16 to 40 px and show the ticker on a neutral disc (components/ui.tsx AssetIcon).

Coverage: 190 of 205 tickers have a real logo, 15 use the designed fallback. Fetched 2026-12-02.

To add or replace one: put a 96 by 96 PNG (transparent outside the mark) or a single-path SVG here, add the ticker to `LOGO_FILES` in lib/asset-logos.ts and add a row below.

| Ticker | Name | Tier | Source |
| --- | --- | --- | --- |
| NVDA | NVIDIA | borrow | Simple Icons 16.39.0 `nvidia` (CC0), brand colour #76B900, upstream https://www.nvidia.com/en-us |
| SPY | SPDR S&P 500 ETF Trust | borrow | site icon https://www.ssga.com/apple-touch-icon.png (State Street Investment Management, the SPDR issuer) (low resolution: 60 px source) |
| SPCX | Space Exploration Technologies Corp | borrow | site icon published on spacex.com (via Google's public favicon service) (low resolution: 48 px source) |
| MSTR | Strategy Inc. | borrow | site icon published on strategy.com (via Google's public favicon service) |
| QQQ | Invesco QQQ | borrow | site icon published on invesco.com (via Google's public favicon service) |
| META | Meta Platforms | borrow | Simple Icons 16.39.0 `meta` (CC0), brand colour #0467DF, upstream https://www.meta.com |
| CRCL | Circle Internet Group | borrow | site icon published on circle.com (via Google's public favicon service) |
| GOOGL | Alphabet Class A | borrow | site icon published on google.com (via Google's public favicon service) |
| TSLA | Tesla | borrow | Simple Icons 16.39.0 `tesla` (CC0), brand colour #CC0000, upstream https://www.tesla.com/tesla-gallery |
| USO | United States Oil Fund | borrow | site icon https://www.uscfinvestments.com/site-template/assets/favicon/apple-touch-icon.png (USCF, the fund issuer) |
| COIN | Coinbase | buy-once | site icon published on coinbase.com (via Google's public favicon service) |
| AAPL | Apple | borrow | Simple Icons 16.39.0 `apple` (CC0), brand colour #000000, upstream https://www.apple.com |
| MU | Micron Technology | borrow | site icon published on micron.com (via Google's public favicon service) |
| AMZN | Amazon | borrow | site icon published on amazon.com (via Google's public favicon service) (low resolution: 48 px source) |
| AMD | AMD | borrow | Simple Icons 16.39.0 `amd` (CC0), brand colour #ED1C24, upstream https://www.amd.com |
| PLTR | Palantir Technologies | borrow | Simple Icons 16.39.0 `palantir` (CC0), brand colour #101113, upstream https://github.com/palantir/conjure/blob/1b0d450dc52c4822b4c9d1da8c61ad7f78855fe5/docs/media/palantir-logo.svg |
| INTC | Intel | borrow | Simple Icons 16.39.0 `intel` (CC0), brand colour #0071C5, upstream https://www.intel.com/content/www/us/en/newsroom/resources/press-kits-intel-overview.html |
| MSFT | Microsoft | borrow | Wikimedia Commons [File:Microsoft icon.svg](https://commons.wikimedia.org/wiki/File:Microsoft_icon.svg) |
| GME | GameStop | borrow | site icon https://www.gamestop.com/ favicon-196x196.png |
| SLV | iShares Silver Trust | borrow | site icon published on ishares.com (via Google's public favicon service) (low resolution: 32 px source) |
| SGOV | iShares 0-3 Month Treasury Bond ETF | borrow | site icon published on ishares.com (via Google's public favicon service) (low resolution: 32 px source) |
| DELL | Dell | borrow | site icon published on dell.com (via Google's public favicon service) (low resolution: 48 px source) |
| GLD | SPDR Gold Shares | buy-once | site icon https://www.spdrgoldshares.com/apple-touch-icon.png (the fund's own site) |
| ANT | Anthropic, PBC Class A Common Stock | buy-once | Simple Icons 16.39.0 `anthropic` (CC0), brand colour #191919, upstream https://www.anthropic.com |
| HIMS | Hims & Hers Health, Inc. | buy-once | site icon published on hims.com (via Google's public favicon service) |
| TTWO | Take-Two Interactive Software | buy-once | Simple Icons 16.39.0 `taketwointeractivesoftware` (CC0), brand colour #000000, upstream https://www.take2games.com/ir |
| TSM | Taiwan Semiconductor Manufacturing | buy-once | designed fallback (no logo found that reads at 16 to 40 px) |
| RDDT | Reddit | buy-once | site icon published on reddit.com (via Google's public favicon service) |
| AMC | AMC Entertainment Holdings, Inc. | buy-once | site icon published on amctheatres.com (via Google's public favicon service) |
| MRNA | Moderna, Inc. | buy-once | site icon published on modernatx.com (via Google's public favicon service) |
| SNDK | Sandisk Corporation | buy-once | site icon published on sandisk.com (via Google's public favicon service) (low resolution: 48 px source) |
| AVGO | Broadcom | buy-once | site icon https://www.broadcom.com/favicon-96x96.png |
| COST | Costco | buy-once | site icon published on costco.com (via Google's public favicon service) (low resolution: 30 px source) |
| BE | Bloom Energy | buy-once | site icon published on bloomenergy.com (via Google's public favicon service) |
| DJT | Trump Media & Technology Group Corp. | buy-once | site icon published on tmtgcorp.com (via Google's public favicon service) |
| CRWV | CoreWeave | buy-once | site icon published on coreweave.com (via Google's public favicon service) |
| NBIS | Nebius Group | buy-once | site icon published on nebius.com (via Google's public favicon service) |
| GLXY | Galaxy Digital Inc. | buy-once | site icon published on galaxy.com (via Google's public favicon service) (low resolution: 48 px source) |
| ORCL | Oracle | buy-once | site icon published on oracle.com (via Google's public favicon service) (low resolution: 32 px source) |
| LLY | Eli Lilly | buy-once | site icon published on lilly.com (via Google's public favicon service) |
| NFLX | Netflix | buy-once | site icon published on netflix.com (via Google's public favicon service) (low resolution: 64 px source) |
| BABA | Alibaba | buy-once | designed fallback (no logo found that reads at 16 to 40 px) |
| NU | Nu | buy-once | site icon published on nubank.com.br (via Google's public favicon service) |
| F | Ford Motor | buy-once | site icon published on ford.com (via Google's public favicon service) |
| PENG | Penguin Solutions | buy-once | site icon published on penguinsolutions.com (via Google's public favicon service) |
| RIVN | Rivian Automotive | buy-once | site icon published on rivian.com (via Google's public favicon service) |
| RBLX | Roblox | buy-once | site icon published on roblox.com (via Google's public favicon service) |
| QUBT | Quantum Computing | buy-once | site icon published on quantumcomputinginc.com (via Google's public favicon service) |
| FIG | Figma, Inc. | buy-once | Wikimedia Commons [File:Figma-logo.svg](https://commons.wikimedia.org/wiki/File:Figma-logo.svg) |
| BA | Boeing | buy-once | Simple Icons 16.39.0 `boeing` (CC0), brand colour #1D439C, upstream https://commons.wikimedia.org/wiki/File:Boeing_full_logo.svg |
| JNJ | Johnson & Johnson | buy-once | site icon published on jnj.com (via Google's public favicon service) |
| USAR | USA Rare Earth | buy-once | site icon published on usare.com (via Google's public favicon service) |
| PFE | Pfizer Inc. | buy-once | site icon published on pfizer.com (via Google's public favicon service) |
| SKHY | SK hynix Inc. American Depositary Shares | buy-once | Wikimedia Commons [File:SK Hynix.svg](https://commons.wikimedia.org/wiki/File:SK_Hynix.svg) |
| MCD | McDonald's | buy-once | Wikimedia Commons [File:McDonald's Golden Arches.svg](https://commons.wikimedia.org/wiki/File:McDonald%27s_Golden_Arches.svg) |
| IBM | International Business Machines Corporation | buy-once | Wikimedia Commons [File:IBM logo.svg](https://commons.wikimedia.org/wiki/File:IBM_logo.svg) |
| TTEQ | T. Rowe Price Exchange-Traded Funds, Inc. T. Rowe Price Technology ETF | buy-once | site icon published on troweprice.com (via Google's public favicon service) |
| NET | Cloudflare, Inc. | buy-once | site icon published on cloudflare.com (via Google's public favicon service) |
| LULU | Lululemon | buy-once | Wikimedia Commons [File:Lululemon Athletica logo.svg](https://commons.wikimedia.org/wiki/File:Lululemon_Athletica_logo.svg) |
| BB | BlackBerry Limited | buy-once | Simple Icons 16.39.0 `blackberry` (CC0), brand colour #000000, upstream https://www.blackberry.com |
| SNAP | Snap Inc. | buy-once | site icon https://www.snapchat.com/apple-touch-icon.png, placed by us on Snapchat's brand yellow #FFFC00 (the transparent icon alone loses its ground) |
| SNOW | Snowflake Inc. | buy-once | site icon published on snowflake.com (via Google's public favicon service) |
| LITE | Lumentum | buy-once | site icon published on lumentum.com (via Google's public favicon service) |
| SHOP | Shopify | buy-once | site icon published on shopify.com (via Google's public favicon service) |
| ASML | ASML Holding NV | buy-once | site icon published on asml.com (via Google's public favicon service) (low resolution: 48 px source) |
| VTI | Vanguard Morningstar Total Stock Market ETF | buy-once | site icon published on vanguard.com (via Google's public favicon service) (low resolution: 32 px source) |
| WYFI | WhiteFiber, Inc. | buy-once | site icon published on whitefiber.com (via Google's public favicon service) |
| MRVL | Marvell Technology | buy-once | site icon published on marvell.com (via Google's public favicon service) |
| UPS | UPS | buy-once | Simple Icons 16.39.0 `ups` (CC0), brand colour #150400, upstream https://www.ups.com |
| PYPL | PayPal | buy-once | Wikimedia Commons [File:PayPal 2024 (Icon).svg](https://commons.wikimedia.org/wiki/File:PayPal_2024_%28Icon%29.svg) |
| DIS | Disney | listed | site icon published on disney.com (via Google's public favicon service) |
| LMT | Lockheed Martin Corp. | listed | site icon https://www.lockheedmartin.com/apple-touch-icon.png |
| QCOM | Qualcomm | listed | Simple Icons 16.39.0 `qualcomm` (CC0), brand colour #3253DC, upstream https://www.qualcomm.com |
| DDOG | Datadog | listed | site icon published on datadoghq.com (via Google's public favicon service) |
| IREN | IREN Limited | listed | site icon published on iren.com (via Google's public favicon service) |
| HPE | Hewlett Packard Enterprise Company | listed | site icon published on hpe.com (via Google's public favicon service) |
| V | Visa | listed | Simple Icons 16.39.0 `visa` (CC0), brand colour #1A1F71, upstream https://merchantsignageeu.visa.com/product.asp?dptID=696 |
| SOXX | iShares Semiconductor ETF | listed | site icon published on ishares.com (via Google's public favicon service) (low resolution: 32 px source) |
| EWY | iShares MSCI South Korea fund | listed | site icon published on ishares.com (via Google's public favicon service) (low resolution: 32 px source) |
| ZM | Zoom | listed | Simple Icons 16.39.0 `zoom` (CC0), brand colour #0B5CFF, upstream https://brand.zoom.us/media-library/ |
| INDA | iShares MSCI India ETF | listed | site icon published on ishares.com (via Google's public favicon service) (low resolution: 32 px source) |
| AMAT | Applied Materials | listed | site icon published on appliedmaterials.com (via Google's public favicon service) |
| SCHD | Schwab US Dividend Equity ETF | listed | Wikimedia Commons [File:Charles Schwab Corporation logo.svg](https://commons.wikimedia.org/wiki/File:Charles_Schwab_Corporation_logo.svg) |
| XOM | ExxonMobil Holdings Corporation | listed | designed fallback (no logo found that reads at 16 to 40 px) |
| NNE | Nano Nuclear Energy | listed | site icon published on nanonuclearenergy.com (via Google's public favicon service) |
| KSS | Kohl's Corporation | listed | site icon published on kohls.com (via Google's public favicon service) (low resolution: 48 px source) |
| AAOI | Applied Optoelectronics | listed | site icon published on ao-inc.com (via Google's public favicon service) (low resolution: 48 px source) |
| TE | T1 Energy Inc. | listed | site icon published on t1energy.com (via Google's public favicon service) |
| CBRS | Cerebras Systems | listed | site icon published on cerebras.ai (via Google's public favicon service) |
| FICO | Fair Isaac Corporation | listed | Wikimedia Commons [File:FICO logo blue 2019.png](https://commons.wikimedia.org/wiki/File:FICO_logo_blue_2019.png) |
| FLY | Firefly Aerospace Inc. | listed | site icon published on fireflyspace.com (via Google's public favicon service) |
| LRCX | Lam Research Corporation | listed | site icon published on lamresearch.com (via Google's public favicon service) |
| RKLB | Rocket Lab Corporation | listed | site icon published on rocketlabcorp.com (via Google's public favicon service) |
| ASTS | AST SpaceMobile | listed | Wikimedia Commons [File:AST SpaceMobile logo.png](https://commons.wikimedia.org/wiki/File:AST_SpaceMobile_logo.png) |
| CRM | Salesforce, Inc. | listed | site icon published on salesforce.com (via Google's public favicon service) (low resolution: 32 px source) |
| P | Everpure | listed | site icon published on purestorage.com (via Google's public favicon service); Pure Storage now trades as Everpure and everpuredata.com serves the same icon (checked 2026-12-02) (low resolution: 48 px source) |
| CIEN | Ciena Corporation | listed | site icon published on ciena.com (via Google's public favicon service) |
| ON | ON Semiconductor Corporation | listed | site icon published on onsemi.com (via Google's public favicon service) (low resolution: 32 px source) |
| APLD | Applied Digital | listed | site icon published on applieddigital.com (via Google's public favicon service) |
| AEHR | Aehr Test Systems | listed | designed fallback (no logo found that reads at 16 to 40 px) |
| TEAM | Atlassian Corporation | listed | site icon published on atlassian.com (via Google's public favicon service) (low resolution: 48 px source) |
| QBTS | D-Wave Quantum | listed | site icon published on dwavequantum.com (via Google's public favicon service) |
| SATS | EchoStar | listed | site icon published on echostar.com (via Google's public favicon service) |
| FIX | Comfort Systems USA, Inc. | listed | site icon published on comfortsystemsusa.com (via Google's public favicon service) |
| MTSI | MACOM Technology Solutions Holdings, Inc. | listed | site icon published on macom.com (via Google's public favicon service) |
| SMCI | Super Micro Computer | listed | Simple Icons 16.39.0 `supermicro` (CC0), brand colour #151F6D, upstream https://www.supermicro.com/manuals/supermicro_logo_guidelines.pdf |
| MXL | MaxLinear | listed | designed fallback (no logo found that reads at 16 to 40 px) |
| RUN | Sunrun Inc. | listed | site icon published on sunrun.com (via Google's public favicon service) |
| WDAY | Workday | listed | site icon published on workday.com (via Google's public favicon service) (low resolution: 32 px source) |
| CRWD | CrowdStrike Holdings | listed | site icon published on crowdstrike.com (via Google's public favicon service) |
| CCL | Carnival Corporation | listed | Wikimedia Commons [File:Carnival Corporation house flag.svg](https://commons.wikimedia.org/wiki/File:Carnival_Corporation_house_flag.svg) |
| PR | Permian Resources | listed | site icon published on permianres.com (via Google's public favicon service) |
| JPM | JPMorgan Chase | listed | site icon published on jpmorganchase.com (via Google's public favicon service) |
| GE | GE Aerospace | listed | site icon published on geaerospace.com (via Google's public favicon service) (low resolution: 48 px source) |
| FUTU | Futu Holdings | listed | site icon published on futuholdings.com (via Google's public favicon service) (low resolution: 32 px source) |
| RCAT | Red Cat Holdings, Inc. | listed | site icon published on redcat.red (via Google's public favicon service) |
| RGTI | Rigetti Computing | listed | site icon published on rigetti.com (via Google's public favicon service) |
| VICR | Vicor Corporation | listed | designed fallback (no logo found that reads at 16 to 40 px) |
| TSEM | Tower Semiconductor | listed | site icon published on towersemi.com (via Google's public favicon service) |
| GLW | Corning | listed | designed fallback (no logo found that reads at 16 to 40 px) |
| PANW | Palo Alto Networks, Inc. | listed | Simple Icons 16.39.0 `paloaltonetworks` (CC0), brand colour #F04E23, upstream https://www.paloaltonetworks.com |
| LHX | L3Harris Technologies, Inc. | listed | designed fallback (no logo found that reads at 16 to 40 px) |
| INTU | Intuit | listed | site icon https://www.intuit.com/ Intuit_FavIcon_192x192.png |
| ELF | e.l.f. Beauty | listed | site icon published on elfcosmetics.com (via Google's public favicon service) |
| GDX | VanEck Gold Miners ETF | listed | designed fallback (no logo found that reads at 16 to 40 px) |
| VST | Vistra Corp. | listed | site icon published on vistracorp.com (via Google's public favicon service) |
| CSCO | Cisco Systems, Inc. | listed | Simple Icons 16.39.0 `cisco` (CC0), brand colour #1BA0D7, upstream https://www.cisco.com |
| FISV | Fiserv, Inc. | listed | Wikimedia Commons [File:Fiserv Logo.svg](https://commons.wikimedia.org/wiki/File:Fiserv_Logo.svg) |
| CVNA | Carvana Co. | listed | site icon published on carvana.com (via Google's public favicon service) |
| AXTI | AXT Inc | listed | site icon published on axt.com (via Google's public favicon service) |
| MOD | Modine Manufacturing Co | listed | site icon published on modine.com (via Google's public favicon service) |
| INFQ | Infleqtion, Inc. | listed | designed fallback (no logo found that reads at 16 to 40 px) |
| OUST | Ouster, Inc. | listed | site icon published on ouster.com (via Google's public favicon service) |
| BND | Vanguard Total Bond Market ETF | listed | site icon published on vanguard.com (via Google's public favicon service) (low resolution: 32 px source) |
| CEG | Constellation Energy Corporation | listed | site icon published on constellationenergy.com (via Google's public favicon service) (low resolution: 32 px source) |
| ALAB | Astera Labs, Inc. | listed | site icon published on asteralabs.com (via Google's public favicon service) |
| TEM | Tempus AI, Inc. | listed | site icon published on tempus.com (via Google's public favicon service) (low resolution: 48 px source) |
| BULL | Webull Corporation | listed | site icon published on webull.com (via Google's public favicon service) |
| UNH | UnitedHealth Group Incorporated | listed | designed fallback (no logo found that reads at 16 to 40 px) |
| CLOV | Clover Health Investments, Corp. | listed | site icon published on cloverhealth.com (via Google's public favicon service) |
| SIMO | Silicon Motion Technology Corporation ADS | listed | site icon https://www.siliconmotion.com/images/touch-icon-144.png |
| WDC | Western Digital Corporation | listed | Wikimedia Commons [File:Western Digital brand mark.svg](https://commons.wikimedia.org/wiki/File:Western_Digital_brand_mark.svg) |
| CLSK | CleanSpark | listed | site icon published on cleanspark.com (via Google's public favicon service) |
| POWL | Powell Industries, Inc. | listed | site icon published on powellind.com (via Google's public favicon service) |
| TER | Teradyne, Inc. | listed | site icon published on teradyne.com (via Google's public favicon service) (low resolution: 48 px source) |
| CLS | Celestica, Inc. | listed | site icon published on celestica.com (via Google's public favicon service) |
| SLS | SELLAS Life Sciences Group, Inc. | listed | site icon published on sellaslifesciences.com (via Google's public favicon service) |
| CRDO | Credo Technology Group Holding Ltd Ordinary Shares | listed | site icon published on credosemi.com (via Google's public favicon service) |
| SMH | VanEck Semiconductor ETF | listed | designed fallback (no logo found that reads at 16 to 40 px) |
| VRT | Vertiv Holdings Co | listed | site icon published on vertiv.com (via Google's public favicon service) |
| NOW | ServiceNow | listed | site icon published on servicenow.com (via Google's public favicon service) |
| XLK | State Street Technology Select Sector SPDR ETF | listed | site icon https://www.ssga.com/apple-touch-icon.png (State Street Investment Management, the SPDR issuer) (low resolution: 60 px source) |
| AMBA | Ambarella, Inc. | listed | site icon published on ambarella.com (via Google's public favicon service) |
| JOBY | Joby Aviation, Inc. | listed | site icon published on jobyaviation.com (via Google's public favicon service) (low resolution: 48 px source) |
| PWR | Quanta Services, Inc. | listed | site icon published on quantaservices.com (via Google's public favicon service) (low resolution: 32 px source) |
| ZS | Zscaler | listed | site icon published on zscaler.com (via Google's public favicon service) |
| SHY | iShares 1-3 Year Treasury Bond ETF | listed | site icon published on ishares.com (via Google's public favicon service) (low resolution: 32 px source) |
| SMR | NuScale Power Corporation | listed | site icon published on nuscalepower.com (via Google's public favicon service) (low resolution: 48 px source) |
| SOUN | SoundHound AI, Inc | listed | site icon published on soundhound.com (via Google's public favicon service) |
| POET | POET Technologies | listed | site icon published on poet-technologies.com (via Google's public favicon service) |
| APP | Applovin Corporation | listed | site icon published on applovin.com (via Google's public favicon service) |
| AEIS | Advanced Energy Industries, Inc. | listed | site icon published on advancedenergy.com (via Google's public favicon service) |
| KTOS | Kratos Defense & Security Solutions, Inc. | listed | site icon published on kratosdefense.com (via Google's public favicon service) (low resolution: 28 px source) |
| JBL | Jabil Inc. | listed | site icon published on jabil.com (via Google's public favicon service) |
| BMNR | BitMine Immersion Technologies | listed | site icon published on bitminetech.io (via Google's public favicon service) |
| ANET | Arista Networks | listed | site icon published on arista.com (via Google's public favicon service) (low resolution: 32 px source) |
| CTSH | Cognizant Technology Solutions Corporation Class A | listed | site icon published on cognizant.com (via Google's public favicon service) |
| PL | Planet Labs PBC | listed | site icon published on planet.com (via Google's public favicon service) |
| IONQ | IonQ | listed | site icon published on ionq.com (via Google's public favicon service) |
| NVTS | Navitas Semiconductor | listed | site icon published on navitassemi.com (via Google's public favicon service) |
| PATH | UiPath, Inc. | listed | Simple Icons 16.39.0 `uipath` (CC0), brand colour #FA4616, upstream https://www.uipath.com/newsroom |
| UMC | United Microelectronics | listed | designed fallback (no logo found that reads at 16 to 40 px) |
| COHR | Coherent Corp. | listed | site icon published on coherent.com (via Google's public favicon service) |
| GEV | GE Vernova Inc. | listed | site icon published on gevernova.com (via Google's public favicon service) (low resolution: 48 px source) |
| AUR | Aurora Innovation, Inc. | listed | site icon published on aurora.tech (via Google's public favicon service) |
| NAVN | Navan, Inc. | listed | site icon published on navan.com (via Google's public favicon service) (low resolution: 32 px source) |
| INOD | Innodata | listed | site icon published on innodata.com (via Google's public favicon service) |
| MPWR | Monolithic Power Systems, Inc. | listed | site icon published on monolithicpower.com (via Google's public favicon service) (low resolution: 32 px source) |
| LUNR | Intuitive Machines | listed | site icon published on intuitivemachines.com (via Google's public favicon service) |
| ABCL | AbCellera Biologics Inc. | listed | site icon published on abcellera.com (via Google's public favicon service) |
| AXON | Axon Enterprise, Inc. | listed | site icon published on axon.com (via Google's public favicon service) |
| EWT | iShares MSCI Taiwan ETF | listed | site icon published on ishares.com (via Google's public favicon service) (low resolution: 32 px source) |
| FTNT | Fortinet, Inc. | listed | site icon published on fortinet.com (via Google's public favicon service) |
| VSAT | ViaSat, Inc. | listed | site icon published on viasat.com (via Google's public favicon service) (low resolution: 32 px source) |
| ADBE | Adobe Inc. | listed | Wikimedia Commons [File:Adobe Corporate Horizontal Red HEX.svg](https://commons.wikimedia.org/wiki/File:Adobe_Corporate_Horizontal_Red_HEX.svg) |
| XNDU | Xanadu Quantum | listed | site icon published on xanadu.ai (via Google's public favicon service) |
| RDW | Redwire | listed | site icon published on rdw.com (via Google's public favicon service) |
| UBER | Uber | listed | site icon published on uber.com (via Google's public favicon service) |
| OKLO | Oklo Inc. | listed | site icon published on oklo.com (via Google's public favicon service) |
| FLNC | Fluence Energy | listed | site icon published on fluenceenergy.com (via Google's public favicon service) |
| SOFI | SoFi Technologies | listed | site icon published on sofi.com (via Google's public favicon service) |
| DOCN | DigitalOcean Holdings, Inc. | listed | site icon published on digitalocean.com (via Google's public favicon service) |
| WULF | TeraWulf Inc. | listed | site icon published on terawulf.com (via Google's public favicon service) |
| TTD | The Trade Desk, Inc. | listed | site icon published on thetradedesk.com (via Google's public favicon service) |
| HWM | Howmet Aerospace Inc. | listed | site icon published on howmet.com (via Google's public favicon service) |
| CELH | Celsius | listed | site icon published on celsius.com (via Google's public favicon service) |
| SPMO | Invesco S&P 500 Momentum ETF | listed | site icon published on invesco.com (via Google's public favicon service) |
| AMKR | Amkor Technology, Inc. | listed | site icon published on amkor.com (via Google's public favicon service) |
| ONTO | Onto Innovation Inc. | listed | designed fallback (no logo found that reads at 16 to 40 px) |
| HII | Huntington Ingalls Industries, Inc. | listed | site icon published on hii.com (via Google's public favicon service) |
| AVAV | AeroVironment, Inc. | listed | site icon published on avinc.com (via Google's public favicon service) |
| MDB | MongoDB | listed | site icon published on mongodb.com (via Google's public favicon service) (low resolution: 64 px source) |
| KLAC | KLA Corporation | listed | site icon published on kla.com (via Google's public favicon service) |
| ZETA | Zeta Global | listed | site icon published on zetaglobal.com (via Google's public favicon service) (low resolution: 30 px source) |
| IBRX | ImmunityBio, Inc. | listed | designed fallback (no logo found that reads at 16 to 40 px) |
