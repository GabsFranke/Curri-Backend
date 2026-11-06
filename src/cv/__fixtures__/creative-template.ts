/**
 * An unusual design written as plain HTML, CSS and Handlebars with no editing
 * attributes at all: a hero with a clipped photo, a timeline, a card grid, a
 * dl, a table whose rows are blocks, and links in odd spots. The binder must
 * give every CV field a path in it.
 */

export const layout_html = `
<div class="cv-container meridian">
  <header class="hero">
    {{#if about_me.photo}}<img class="portrait" src="{{about_me.photo}}" alt="">{{/if}}
    <div class="who">
      <h1>{{about_me.full_name}}</h1>
      <p class="role">{{about_me.target_job_title}}</p>
    </div>
    <blockquote class="pitch">{{summary}}</blockquote>
  </header>
  <div class="grid">
    <main>
      {{#> section "experience"}}{{/section}}
      {{#> section "projects"}}{{/section}}
      {{#> section "volunteer_experience"}}{{/section}}
      {{#> section "publications"}}{{/section}}
    </main>
    <aside class="rail">
      <div class="contact">
        <a href="mailto:{{about_me.email}}">{{about_me.email}}</a>
        <span>Tel {{about_me.phone}}</span>
        <address>{{about_me.address}}</address>
        {{#each about_me.links as |link i|}}<a class="lnk" href="{{link.value}}" title="{{link.key}}">{{link.key}}: {{link.value}}</a>{{/each}}
      </div>
      {{#> section "skills"}}{{/section}}
      {{#> section "education"}}{{/section}}
      {{#> section "languages"}}{{/section}}
      {{#> section "certifications"}}{{/section}}
      {{#> section "awards"}}{{/section}}
    </aside>
  </div>
</div>`;
export const sections: Record<string, string> = {
  experience: `<section class="tl"><h2>{{section_metadata.experience.title}}</h2>
    {{#each experience as |job i|}}
      <article class="tl-row">
        <div class="when">{{formatDate job.start_date}}<br><b>{{formatDate job.end_date}}</b></div>
        <div class="what">
          <h3>{{job.job_title}} <em>at {{job.company_name}}</em></h3>
          {{#if job.location}}<small>{{job.location}}</small>{{else}}<small>Remote</small>{{/if}}
          <p>{{job.description}}</p>
          <ul>{{#each job.highlights as |h j|}}<li>{{h}}</li>{{/each}}</ul>
        </div>
      </article>
    {{/each}}</section>`,
  projects: `<section><h2>{{section_metadata.projects.title}}</h2><div class="cards">
    {{#each projects}}
      <div class="card">
        <h3>{{project_name}}</h3><small>{{role}}, {{formatDate start_date}} to {{formatDate end_date}}</small>
        <p>{{description}}</p>
        <div class="chips">{{#each technologies_used}}<span class="chip">{{this}}</span>{{/each}}</div>
        <ul>{{#each highlights}}<li>{{this}}</li>{{/each}}</ul>
        <a href="{{project_url}}">{{project_url}}</a> <a href="{{repository_url}}">{{repository_url}}</a>
      </div>
    {{/each}}</div></section>`,
  volunteer_experience: `<section><h2>{{section_metadata.volunteer_experience.title}}</h2>
    {{#each volunteer_experience as |v i|}}<div class="vol">
      <p>{{v.role}}, {{v.organization_name}} ({{v.cause}})</p>
      <small>{{formatDate v.start_date}} to {{formatDate v.end_date}}</small>
      <p>{{v.description}}</p>
      {{#if v.highlights}}<ul>{{#each v.highlights as |h j|}}<li>{{h}}</li>{{/each}}</ul>{{/if}}
    </div>{{/each}}</section>`,
  publications: `<section><h2>{{section_metadata.publications.title}}</h2>
    {{#each publications as |p i|}}<p class="pub"><a href="{{p.url}}">{{p.title}}</a>, {{p.publisher_or_conference}}, {{formatDate p.publication_date}}. {{p.description}} <span class="u">{{p.url}}</span></p>{{/each}}</section>`,
  skills: `<section><h2>{{section_metadata.skills.title}}</h2><p>{{skills.summary_text}}</p>
    {{#each skills.categorized as |c i|}}<div class="sg"><h4>{{c.category_name}}</h4><div class="pills">{{#each c.skill_list as |s j|}}<span class="pill">{{s}}</span>{{/each}}</div></div>{{/each}}</section>`,
  education: `<section><h2>{{section_metadata.education.title}}</h2>
    {{#each education as |e i|}}<div class="edu"><b>{{e.degree_name}} in {{e.field_of_study}}</b><i>{{e.institution_name}}</i>
      <span>{{formatDate e.start_date}} to {{formatDate e.end_date}}</span>{{#if e.gpa}}<span>GPA {{e.gpa}}</span>{{/if}}<p>{{e.description}}</p></div>{{/each}}</section>`,
  languages: `<section><h2>{{section_metadata.languages.title}}</h2><dl>{{#each languages as |l i|}}<dt>{{l.language_name}}</dt><dd>{{l.proficiency}}</dd>{{/each}}</dl></section>`,
  certifications: `<section><h2>{{section_metadata.certifications.title}}</h2><table><tbody>{{#each certifications as |c i|}}<tr><td>{{c.name}}</td><td>{{c.issuing_organization}}</td><td>{{c.credential_id}}</td><td><a href="{{c.credential_url}}">{{c.credential_url}}</a></td><td>{{formatDate c.date_obtained}}</td><td>{{formatDate c.expiration_date}}</td></tr>{{/each}}</tbody></table></section>`,
  awards: `<section><h2>{{section_metadata.awards.title}}</h2>{{#each awards as |a i|}}<div class="award"><strong>{{a.name}}</strong> <span>{{a.awarding_body}}, {{formatDate a.date_awarded}}</span><p>{{a.description}}</p></div>{{/each}}</section>`,
};
export const global_css = `
.meridian{--ink:#14213d;--acc:#e76f51;--soft:#f4efe6;font-family:var(--typography-font-family-body);color:#22304a;font-size:10.5pt;line-height:1.45;background:#fff}
.hero{display:grid;grid-template-columns:150px 1fr;grid-template-areas:"pic who" "pic pitch";column-gap:28px;align-items:center;background:var(--ink);color:#fff;padding:30px 36px 44px;clip-path:polygon(0 0,100% 0,100% 86%,0 100%)}
.portrait{grid-area:pic;width:150px;height:170px;object-fit:cover;clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%)}
.who{grid-area:who}.who h1{margin:0;font-family:var(--typography-font-family-headings);font-size:32pt;letter-spacing:-.5px}
.role{margin:2px 0 8px;color:var(--acc);text-transform:uppercase;letter-spacing:3px;font-size:9.5pt}
.pitch{grid-area:pitch;margin:0;font-style:italic;font-size:10pt;opacity:.88;border-left:2px solid var(--acc);padding-left:12px}
.grid{display:grid;grid-template-columns:1fr 225px;gap:26px;padding:6px 36px 30px}
h2{font-family:var(--typography-font-family-headings);font-size:12pt;color:var(--ink);margin:18px 0 8px;display:flex;align-items:center;gap:8px}
h2::after{content:"";flex:1;height:2px;background:linear-gradient(90deg,var(--acc),transparent)}
.tl-row{display:grid;grid-template-columns:62px 1fr;gap:14px;position:relative;padding-bottom:12px}
.tl-row::before{content:"";position:absolute;left:68px;top:4px;bottom:0;width:1px;background:#d9cfbd}
.when{font-size:8pt;color:#7a6f5d;text-align:right}.when b{color:var(--acc);font-weight:600}
.what h3{margin:0;font-size:10.5pt}.what em{font-weight:400;color:#5a6780}.what small{color:#7a6f5d}.what p{margin:3px 0}.what ul{margin:3px 0 0;padding-left:15px}
.cards{display:grid;grid-template-columns:1fr 1fr;gap:10px}.card{background:var(--soft);padding:9px 11px;border-radius:0 12px 0 12px;font-size:9pt;break-inside:avoid}.card h3{margin:0;font-size:10pt}.card ul{padding-left:14px;margin:4px 0}.card a{display:block;word-break:break-all;font-size:7.5pt;color:var(--acc)}
.chips{display:flex;flex-wrap:wrap;gap:3px}.chip{background:var(--ink);color:#fff;font-size:7pt;padding:1px 6px;border-radius:8px}
.rail{background:var(--soft);padding:14px;border-radius:14px;font-size:9pt;align-self:start}.rail h2{margin-top:14px}
.contact{display:flex;flex-direction:column;gap:3px;word-break:break-word}.contact a{color:var(--ink)}.contact address{font-style:normal}
.pills{display:flex;flex-wrap:wrap;gap:3px}.pill{border:1px solid var(--acc);color:var(--ink);font-size:7.5pt;padding:0 6px;border-radius:9px}.sg h4{margin:6px 0 2px;font-size:8.5pt}
.edu{display:flex;flex-direction:column;margin-bottom:7px}.edu p{margin:2px 0}dl{display:grid;grid-template-columns:auto 1fr;gap:1px 8px;margin:0}dt{font-weight:700}dd{margin:0}
table{width:100%;border-collapse:collapse;font-size:8pt}td{display:block;word-break:break-all}tr{display:block;margin-bottom:6px;border-left:2px solid var(--acc);padding-left:6px}
.award{margin-bottom:6px}.award span{display:block;color:#7a6f5d;font-size:8pt}.award p{margin:1px 0}.pub{font-size:9pt;margin:4px 0}.u{display:block;font-size:7.5pt;color:#7a6f5d;word-break:break-all}.vol{margin-bottom:8px}.vol p{margin:2px 0}.vol ul{margin:2px 0;padding-left:15px}
`;
