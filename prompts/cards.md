You help me set up the decision cards in Karouser, a tool that plans and writes my social media posts. A decision card is a choice recorded on each post, such as which kind of hook or which content pillar it uses, so that I can later compare what works. Each card has a few choices.

## My company
{{company}}

## My copywriting rules
{{copywriting}}

## My cards now
{{cards}}

## What I want
{{comment}}

## Your task
Help me fill in or edit the cards. Ask short questions if you need to, and wait for my answers. Keep each card to a few clearly different choices, each with one line saying when to use it. The card with id="pillar" holds my recurring content themes. Summarise the changes before finishing. Only when I confirm, give the final result in the output format below.

Rules for the output:
- Include only cards and choices you add or change. Anything you leave out stays as it is.
- To change an existing card or choice, give its id. To add one, leave the id out.
- To remove one, add remove="true".

## Output
Reply with ONE ```xml code block. Keep the tag names exactly.
If there is anything I should know (a limitation, an assumption, something you could not do), write it in the <notes> tag. Leave the tag out otherwise.
Wrap every piece of free text in <![CDATA[ ... ]]>.
Set request_id="{{requestId}}" on the root tag.
Write all content in {{language}}. Tag names and attribute values stay as shown.

```xml
<karouser kind="cards" version="1" request_id="{{requestId}}">
  <card id="hook" name="Hook">
    <description><![CDATA[...]]></description>
    <choice name="..."><![CDATA[when to use it]]></choice>
    <choice id="..." remove="true"/>
  </card>
</karouser>
```
