// Municipality only: preserve original facts; classify responsibility at read time.
export function cityKeySql(city:string){return `regexp_replace(translate(lower(COALESCE(${city},'')),'áàâãäéèêëíìîïóòôõöúùûüç','aaaaaeeeeiiiiooooouuuuc'),'[^a-z0-9]','','g')`;}
export function territorySql(unit:string,city:string){const key=cityKeySql(city);return `CASE WHEN ${key} IN ('','naoinformado','null','undefined') THEN 'unknown' WHEN (${unit} IN ('maua','maua2') AND ${key}='maua') OR (${unit}='rbp' AND ${key} IN ('ribeiraopires','riograndedaserra')) THEN 'eligible' ELSE 'triage' END`;}
