::  %commonwealth-bridge: Tier 2.1 Urbit companion clubhouse Gall agent.
::  Verifies portable 32-byte Ed25519 signatures from Commonwealth
::  (Pear/Hypercore) nodes without ASN.1 DER headers via veri-octs:ed:crypto.
::
/+  default-agent, dbug
|%
+$  linked-member
  $:  member-id=@t
      cw-ed-pub=@ux
      ship-ed-pub=@ux
      life=@ud
      linked-at=@ud
  ==
::
+$  verified-fact
  $:  seq=@ud
      author-id=@t
      author-ed-pub=@ux
      linked-ship=(unit @p)
      feed-name=@t
      content-sha256=@t
      published-at=@ud
      signed-utf8=@t
      sig-hex=@ux
  ==
::
+$  state-0
  $:  %0
      seq=@ud
      linked-members=(map @p linked-member)
      verified-facts=(list verified-fact)
      last-status=@t
  ==
::
+$  versioned-state
  $%  state-0
  ==
::
+$  action
  $%  $:  %link-member
          who=@p
          member-id=@t
          cw-ed-pub=@ux
          ship-ed-pub=@ux
          life=@ud
          linked-at=@ud
          signed-utf8=@t
          cw-sig=@ux
          ship-sig=@ux
      ==
      $:  %ingest-commonwealth-fact
          author-id=@t
          author-ed-pub=@ux
          linked-ship=(unit @p)
          feed-name=@t
          content-sha256=@t
          published-at=@ud
          signed-utf8=@t
          sig-hex=@ux
      ==
  ==
::
+$  card  card:agent:gall
::  Verify a raw 64-byte Ed25519 signature over UTF-8 cord bytes.
::  Commonwealth exports raw 32-byte pubkeys and 64-byte signatures in
::  network (big-endian) hex order. Hoon @ux literals keep that order, while
::  ed:crypto expects LSB-first atoms, so pub-be (32B) and sig-be (64B) are
::  byte-reversed via (rev 3 ...) and the UTF-8 cord is passed as octs.
::
++  verify-ed25519-raw
  |=  [msg=@t sig-be=@ux pub-be=@ux]
  ^-  ?
  =/  pub-le=@  (rev 3 32 pub-be)
  =/  sig-le=@  (rev 3 64 sig-be)
  =/  msg-octs=octs  [(met 3 msg) msg]
  (veri-octs:ed:crypto sig-le msg-octs pub-le)
--
::
%-  agent:dbug
=|  state-0
=*  state  -
^-  agent:gall
|_  =bowl:gall
+*  this  .
    def   ~(. (default-agent this %|) bowl)
::
++  on-init
  ^-  (quip card _this)
  =.  last-status.state  'commonwealth-bridge-initialized'
  `this
::
++  on-save
  ^-  vase
  !>(state)
::
++  on-load
  |=  old-vase=vase
  ^-  (quip card _this)
  =/  old  !<(versioned-state old-vase)
  ?-  -.old
    %0  `this(state old)
  ==
::
++  on-poke
  |=  [=mark =vase]
  ^-  (quip card _this)
  ?.  ?=(%noun mark)
    (on-poke:def mark vase)
  =/  act  ;;(action q.vase)
  ?-    -.act
      %link-member
    ?>  |(=(our.bowl src.bowl) =(who.act src.bowl))
    ?>  (verify-ed25519-raw signed-utf8.act cw-sig.act cw-ed-pub.act)
    ?>  (verify-ed25519-raw signed-utf8.act ship-sig.act ship-ed-pub.act)
    =/  entry=linked-member
      [member-id.act cw-ed-pub.act ship-ed-pub.act life.act linked-at.act]
    =.  linked-members.state  (~(put by linked-members.state) who.act entry)
    =.  seq.state  +(seq.state)
    =.  last-status.state  (crip "linked:{(scow %p who.act)}")
    :_  this
    [%give %fact ~[/bridge] %noun !>([%member-linked who.act entry])]~
  ::
      %ingest-commonwealth-fact
    ?>  (verify-ed25519-raw signed-utf8.act sig-hex.act author-ed-pub.act)
    =?  linked-ship.act  ?=(^ linked-ship.act)
      =/  m=(unit linked-member)  (~(get by linked-members.state) u.linked-ship.act)
      ?>  ?=(^ m)
      ?>  =(cw-ed-pub.u.m author-ed-pub.act)
      linked-ship.act
    =.  seq.state  +(seq.state)
    =/  fact=verified-fact
      :*  seq.state
          author-id.act
          author-ed-pub.act
          linked-ship.act
          feed-name.act
          content-sha256.act
          published-at.act
          signed-utf8.act
          sig-hex.act
      ==
    =.  verified-facts.state  (snoc verified-facts.state fact)
    =.  last-status.state  (crip "fact-verified:{(trip feed-name.act)}")
    :_  this
    [%give %fact ~[/bridge] %noun !>([%fact-ingested fact])]~
  ==
::
++  on-watch
  |=  =path
  ^-  (quip card _this)
  ?>  ?=([%bridge ~] path)
  :_  this
  [%give %fact ~ %noun !>([seq.state linked-members.state verified-facts.state])]~
::
++  on-leave  on-leave:def
::
++  on-peek
  |=  =path
  ^-  (unit (unit cage))
  ?+    path  (on-peek:def path)
      [%x %state ~]
    ``noun+!>(state)
  ::
      [%x %member @ ~]
    =/  who=@p  (slav %p i.t.t.path)
    ``noun+!>((~(get by linked-members.state) who))
  ==
::
++  on-agent  on-agent:def
++  on-arvo   on-arvo:def
++  on-fail   on-fail:def
--
