"""Is the place a candidate typed outside India? Only says yes when it names another country or a well-known city there.
Blank and unknown places are never "outside": those stay with HR."""
from __future__ import annotations

import re
from typing import Optional

COUNTRIES = """afghanistan albania algeria andorra angola argentina armenia australia austria azerbaijan bahamas bahrain
bangladesh barbados belarus belgium belize benin bhutan bolivia bosnia botswana brazil brasil brunei bulgaria burundi
cambodia cameroon canada chad chile china colombia comoros congo croatia cuba cyprus czechia denmark djibouti ecuador
egypt eritrea estonia eswatini ethiopia fiji finland france gabon gambia germany ghana greece grenada guatemala guinea
guyana haiti honduras hungary iceland indonesia iran iraq ireland israel italy jamaica japan jordan kazakhstan kenya
kosovo kuwait kyrgyzstan laos latvia lebanon lesotho liberia libya liechtenstein lithuania luxembourg madagascar malawi
malaysia maldives mali malta mauritania mauritius mexico moldova monaco mongolia montenegro morocco mozambique myanmar
namibia nepal netherlands nicaragua niger nigeria norway oman pakistan palestine panama paraguay peru philippines poland
portugal qatar romania russia rwanda senegal serbia seychelles singapore slovakia slovenia somalia spain sudan suriname
sweden switzerland syria taiwan tajikistan tanzania thailand togo tunisia turkey turkmenistan uganda ukraine uruguay
uzbekistan vanuatu venezuela vietnam yemen zambia zimbabwe england scotland wales uae uk usa""".split() + [
    "burkina faso", "cape verde", "costa rica", "czech republic", "dominican republic", "el salvador", "hong kong",
    "ivory coast", "new zealand", "north macedonia", "papua new guinea", "saudi arabia", "sierra leone", "south africa",
    "south korea", "sri lanka", "trinidad", "united arab emirates", "united kingdom", "united states", "viet nam"]

# Well-known cities people write without a country. Names that are also places in India are left out on purpose.
CITIES = """abidjan abuja accra algiers amman amsterdam ankara antananarivo athens auckland baghdad baku bangkok barcelona
beijing beirut bekasi berlin birmingham bogota boston brisbane brussels bucharest budapest cairo casablanca chengdu
chicago chittagong colombo copenhagen coventry dallas dhaka doha dubai dublin edinburgh faisalabad frankfurt glasgow
guangzhou hamburg hanoi harare helsinki houston islamabad istanbul jakarta jeddah johannesburg kabul kampala karachi
kathmandu khartoum kigali kyiv lagos lahore leeds leicester lima lisbon liverpool london luanda lusaka madrid manama
manchester manila melbourne milan minsk montreal moscow munich muscat nairobi osaka oslo owerri paris perth peshawar
porto prague rawalpindi riga riyadh rome santiago seattle seoul shanghai sharjah shenzhen sofia stockholm sydney taipei
tashkent tbilisi tehran tokyo toronto tunis vancouver vienna warsaw yangon yerevan zagreb zurich""".split() + [
    "abu dhabi", "addis ababa", "belo horizonte", "buenos aires", "cape town", "dar es salaam", "ho chi minh", "kuala lumpur",
    "los angeles", "mexico city", "new york", "phnom penh", "rio de janeiro", "san francisco", "sao paulo", "tel aviv"]

_ABROAD = re.compile(r"\b(?:" + "|".join(re.escape(x) for x in sorted(COUNTRIES + CITIES, key=len, reverse=True)) + r")\b")
_WISH = re.compile(r"\([^)]*\)|\b(?:open to|willing|relocat|moving to|prefer).*")   # where they would go, not where they are


def outside_india(location: Optional[str]) -> bool:
    text = _WISH.sub(" ", (location or "").lower().replace(".", ""))
    return not re.search(r"\b(?:india|bharat)\b", text) and bool(_ABROAD.search(text))
