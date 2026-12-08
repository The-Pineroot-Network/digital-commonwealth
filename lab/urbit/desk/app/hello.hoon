::  Commonwealth Hello Gall agent for Round 4 validation.
::
/+  default-agent, dbug
|%
+$  member-info
  $:  active=?
      scopes=(set term)
  ==
::
+$  post
  $:  seq=@ud
      author=@p
      scope=term
      text=@t
  ==
::
+$  envelope
  $:  seq=@ud
      sender=@p
      recipient=@p
      sender-pass=pass
      cipher=@ux
  ==
::
+$  ledger
  $:  seq=@ud
      founder=(unit ship)
      stewards=(set ship)
      pubkeys=(map ship pass)
      members=(map ship member-info)
      posts=(list post)
      sealed=(list envelope)
  ==
::
+$  state-0
  $:  %0
      =ledger
      ring=@
      leader=(unit ship)
      last-status=@t
      last-pub=(unit [scope=@tas ok=?])
      last-decrypted=(unit @t)
  ==
::
+$  versioned-state
  $%  state-0
  ==
::
+$  action
  $%  [%init-founder ~]
      [%add-steward who=@p]
      [%follow who=@p]
      [%register-key =pass]
      [%admit who=@p]
      [%grant who=@p scope=@tas]
      [%revoke-scope who=@p scope=@tas]
      [%revoke-member who=@p]
      [%publish scope=@tas text=@t]
      [%probe-post target=@p scope=@tas text=@t]
      [%submit-post scope=@tas text=@t]
      [%send-sealed recipient=@p relay=@p text=@t]
      [%store-sealed recipient=@p sender-pass=pass cipher=@ux]
      [%decrypt-sealed seq=@ud]
  ==
::
+$  card  card:agent:gall
::
++  ledger-to-json
  |=  st=state-0
  ^-  json
  =,  enjs:format
  %-  pairs
  :~  ['seq' (numb seq.ledger.st)]
      ['founder' ?~(founder.ledger.st ~ s+(scot %p u.founder.ledger.st))]
      ['leader' ?~(leader.st ~ s+(scot %p u.leader.st))]
      ['last_status' s+last-status.st]
      :-  'last_pub'
      ?~  last-pub.st  ~
      (pairs ~[['scope' s+scope.u.last-pub.st] ['ok' b+ok.u.last-pub.st]])
      ['last_decrypted' ?~(last-decrypted.st ~ s+u.last-decrypted.st)]
      :-  'stewards'
      :-  %a
      (turn ~(tap in stewards.ledger.st) |=(s=@p s+(scot %p s)))
      :-  'pubkeys'
      :-  %o
      %-  malt
      %+  turn  ~(tap by pubkeys.ledger.st)
      |=([s=@p p=pass] [(scot %p s) s+(scot %ux p)])
      :-  'members'
      :-  %o
      %-  malt
      %+  turn  ~(tap by members.ledger.st)
      |=  [s=@p m=member-info]
      :-  (scot %p s)
      %-  pairs
      :~  ['active' b+active.m]
          ['scopes' a+(turn ~(tap in scopes.m) |=(t=@tas s+t))]
      ==
      :-  'posts'
      :-  %a
      %+  turn  posts.ledger.st
      |=  p=post
      %-  pairs
      :~  ['seq' (numb seq.p)]
          ['author' s+(scot %p author.p)]
          ['scope' s+scope.p]
          ['text' s+text.p]
      ==
      :-  'sealed'
      :-  %a
      %+  turn  sealed.ledger.st
      |=  e=envelope
      %-  pairs
      :~  ['seq' (numb seq.e)]
          ['sender' s+(scot %p sender.e)]
          ['recipient' s+(scot %p recipient.e)]
          ['sender_pass' s+(scot %ux sender-pass.e)]
          ['cipher_hex' s+(scot %ux cipher.e)]
      ==
  ==
::
++  seal-payload
  |=  [ring=@ rpk=pass eny=@ txt=@t]
  ^-  @ux
  ?>  =('b' (end 3 rpk))
  =/  our-crub  (nol:nu:crub:crypto ring)
  =/  sk=@  (rsh 8 (rsh 3 sec:ex.our-crub))
  =/  pk=@  (rsh 8 (rsh 3 rpk))
  =/  shar=@  (shax (shar:ed:crypto pk sk))
  =/  ek=@  (shax (cat 3 'enc' shar))
  =/  mk=@  (shax (cat 3 'mac' shar))
  =/  sm=@ux  (sign:as.our-crub txt)
  =/  iv=@H  (end 7 (shax (cat 3 eny sm)))
  =/  ln=@ud  (met 3 sm)
  =/  cp=@ux  (~(en ctrc:aes:crypto ek 7 ln iv) sm)
  =/  tg=@  (hmac-sha256:hmac:crypto mk (jam [iv ln cp]))
  `@ux`(jam [iv ln cp tg])
::
++  open-payload
  |=  [ring=@ spk=pass blob=@ux]
  ^-  (unit @ux)
  ?>  =('b' (end 3 spk))
  =/  our-crub  (nol:nu:crub:crypto ring)
  =/  sk=@  (rsh 8 (rsh 3 sec:ex.our-crub))
  =/  pk=@  (rsh 8 (rsh 3 spk))
  =/  shar=@  (shax (shar:ed:crypto pk sk))
  =/  ek=@  (shax (cat 3 'enc' shar))
  =/  mk=@  (shax (cat 3 'mac' shar))
  =+  ;;([iv=@ ln=@ cp=@ tg=@] (cue blob))
  ?.  =(tg (hmac-sha256:hmac:crypto mk (jam [iv ln cp])))
    ~
  =/  sm=@ux  (~(de ctrc:aes:crypto ek 7 ln iv) cp)
  (sure:as:(com:nu:crub:crypto spk) sm)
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
  =/  our-crub  (pit:nu:crub:crypto 512 eny.bowl)
  =.  ring.state  sec:ex.our-crub
  =.  last-status.state  'initialized'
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
      %init-founder
    ?>  =(our.bowl src.bowl)
    ?>  =(~ founder.ledger.state)
    =/  our-crub  (nol:nu:crub:crypto ring.state)
    =.  founder.ledger.state  `our.bowl
    =.  stewards.ledger.state  (~(put in stewards.ledger.state) our.bowl)
    =.  pubkeys.ledger.state  (~(put by pubkeys.ledger.state) our.bowl pub:ex.our-crub)
    =.  seq.ledger.state  +(seq.ledger.state)
    =.  last-status.state  'founder-initialized'
    :_  this
    [%give %fact ~[/state] %noun !>(ledger.state)]~
  ::
      %add-steward
    ?>  (~(has in stewards.ledger.state) our.bowl)
    ?>  (~(has in stewards.ledger.state) src.bowl)
    =.  stewards.ledger.state  (~(put in stewards.ledger.state) who.act)
    =.  seq.ledger.state  +(seq.ledger.state)
    =.  last-status.state  'steward-added'
    :_  this
    [%give %fact ~[/state] %noun !>(ledger.state)]~
  ::
      %follow
    ?>  =(our.bowl src.bowl)
    =/  our-crub  (nol:nu:crub:crypto ring.state)
    =/  leave-cards=(list card)
      ?~  leader.state  ~
      ?:  =(u.leader.state who.act)  ~
      [%pass /sub/(scot %p u.leader.state) %agent [u.leader.state %hello] %leave ~]~
    =.  leader.state  `who.act
    =.  last-status.state  (crip "following:{(scow %p who.act)}")
    :_  this
    ^-  (list card)
    %+  weld  leave-cards
    ^-  (list card)
    :~  [%pass /sub/(scot %p who.act) %agent [who.act %hello] %watch /state]
        [%pass /reg/(scot %p who.act) %agent [who.act %hello] %poke %noun !>([%register-key pub:ex.our-crub])]
    ==
  ::
      %register-key
    ?>  (~(has in stewards.ledger.state) our.bowl)
    =.  pubkeys.ledger.state  (~(put by pubkeys.ledger.state) src.bowl pass.act)
    =.  seq.ledger.state  +(seq.ledger.state)
    =.  last-status.state  'key-registered'
    :_  this
    [%give %fact ~[/state] %noun !>(ledger.state)]~
  ::
      %admit
    ?>  (~(has in stewards.ledger.state) our.bowl)
    ?>  (~(has in stewards.ledger.state) src.bowl)
    =/  prev=(unit member-info)  (~(get by members.ledger.state) who.act)
    =/  next=member-info  ?~(prev [%.y ~] u.prev(active %.y))
    =.  members.ledger.state  (~(put by members.ledger.state) who.act next)
    =.  seq.ledger.state  +(seq.ledger.state)
    =.  last-status.state  'member-admitted'
    :_  this
    [%give %fact ~[/state] %noun !>(ledger.state)]~
  ::
      %grant
    ?>  (~(has in stewards.ledger.state) our.bowl)
    ?>  (~(has in stewards.ledger.state) src.bowl)
    =/  m=member-info  ~|(%unknown-member (~(got by members.ledger.state) who.act))
    ?>  active.m
    =.  scopes.m  (~(put in scopes.m) scope.act)
    =.  members.ledger.state  (~(put by members.ledger.state) who.act m)
    =.  seq.ledger.state  +(seq.ledger.state)
    =.  last-status.state  'scope-granted'
    :_  this
    [%give %fact ~[/state] %noun !>(ledger.state)]~
  ::
      %revoke-scope
    ?>  (~(has in stewards.ledger.state) our.bowl)
    ?>  (~(has in stewards.ledger.state) src.bowl)
    =/  m=member-info  ~|(%unknown-member (~(got by members.ledger.state) who.act))
    =.  scopes.m  (~(del in scopes.m) scope.act)
    =.  members.ledger.state  (~(put by members.ledger.state) who.act m)
    =.  seq.ledger.state  +(seq.ledger.state)
    =.  last-status.state  'scope-revoked'
    :_  this
    [%give %fact ~[/state] %noun !>(ledger.state)]~
  ::
      %revoke-member
    ?>  (~(has in stewards.ledger.state) our.bowl)
    ?>  (~(has in stewards.ledger.state) src.bowl)
    =/  m=member-info  ~|(%unknown-member (~(got by members.ledger.state) who.act))
    =.  active.m  %.n
    =.  members.ledger.state  (~(put by members.ledger.state) who.act m)
    =.  seq.ledger.state  +(seq.ledger.state)
    =.  last-status.state  'member-revoked'
    :_  this
    [%give %fact ~[/state] %noun !>(ledger.state)]~
  ::
      %publish
    ?>  =(our.bowl src.bowl)
    =/  target=@p  ~|(%no-leader (need leader.state))
    =.  last-pub.state  ~
    =.  last-status.state  (crip "publishing:{(trip scope.act)}")
    :_  this
    [%pass /pub/[scope.act] %agent [target %hello] %poke %noun !>([%submit-post scope.act text.act])]~
  ::
      %probe-post
    ?>  =(our.bowl src.bowl)
    =.  last-pub.state  ~
    =.  last-status.state  (crip "probing:{(trip scope.act)}")
    :_  this
    [%pass /pub/[scope.act] %agent [target.act %hello] %poke %noun !>([%submit-post scope.act text.act])]~
  ::
      %submit-post
    =/  m=(unit member-info)  (~(get by members.ledger.state) src.bowl)
    ?~  m
      ~|(%not-active-member !!)
    ?.  active.u.m
      ~|(%not-active-member !!)
    ?.  (~(has in scopes.u.m) scope.act)
      ~|(%scope-denied !!)
    ?.  (~(has in stewards.ledger.state) our.bowl)
      ~|(%not-steward !!)
    =.  seq.ledger.state  +(seq.ledger.state)
    =/  p=post  [seq.ledger.state src.bowl scope.act text.act]
    =.  posts.ledger.state  (snoc posts.ledger.state p)
    =.  last-status.state  'post-accepted'
    :_  this
    [%give %fact ~[/state] %noun !>(ledger.state)]~
  ::
      %send-sealed
    ?>  =(our.bowl src.bowl)
    =/  rpk=pass  ~|(%missing-recipient-pubkey (~(got by pubkeys.ledger.state) recipient.act))
    =/  our-crub  (nol:nu:crub:crypto ring.state)
    =/  cipher=@ux  (seal-payload ring.state rpk eny.bowl text.act)
    =.  last-status.state  'sealed-sent'
    :_  this
    [%pass /seal %agent [relay.act %hello] %poke %noun !>([%store-sealed recipient.act pub:ex.our-crub cipher])]~
  ::
      %store-sealed
    ?>  (~(has in stewards.ledger.state) our.bowl)
    ?.  |(=(src.bowl our.bowl) (~(has in stewards.ledger.state) src.bowl) (~(has by members.ledger.state) src.bowl))
      ~|(%unauthorized-relay !!)
    =.  seq.ledger.state  +(seq.ledger.state)
    =/  env=envelope  [seq.ledger.state src.bowl recipient.act sender-pass.act cipher.act]
    =.  sealed.ledger.state  (snoc sealed.ledger.state env)
    =.  last-status.state  'sealed-stored'
    :_  this
    [%give %fact ~[/state] %noun !>(ledger.state)]~
  ::
      %decrypt-sealed
    ?>  =(our.bowl src.bowl)
    =/  envs=(list envelope)  sealed.ledger.state
    =/  found=(unit envelope)
      |-
      ?~  envs  ~
      ?:  =(seq.i.envs seq.act)  `i.envs
      $(envs t.envs)
    =/  env=envelope  ~|(%envelope-not-found (need found))
    =/  plain=(unit @ux)  (open-payload ring.state sender-pass.env cipher.env)
    ?~  plain
      =.  last-decrypted.state  ~
      =.  last-status.state  'decrypt-failed'
      `this
    =.  last-decrypted.state  ``@t`u.plain
    =.  last-status.state  'decrypt-ok'
    `this
  ==
::
++  on-watch
  |=  =path
  ^-  (quip card _this)
  ?>  ?=([%state ~] path)
  :_  this
  [%give %fact ~ %noun !>(ledger.state)]~
::
++  on-leave  on-leave:def
::
++  on-peek
  |=  =path
  ^-  (unit (unit cage))
  ?+    path  (on-peek:def path)
      [%x %json ~]
    ``noun+!>((en:json:html (ledger-to-json state)))
  ==
::
++  on-agent
  |=  [=wire =sign:agent:gall]
  ^-  (quip card _this)
  ?-    -.sign
      %poke-ack
    ?+    wire  (on-agent:def wire sign)
        [%pub @ ~]
      ?~  p.sign
        `this(last-pub.state `[`@tas`i.t.wire %.y])
      `this(last-pub.state `[`@tas`i.t.wire %.n])
    ::
        [%reg @ ~]
      ?~  p.sign
        `this(last-status.state 'key-acked')
      `this(last-status.state 'key-nacked')
    ::
        [%seal ~]
      ?~  p.sign
        `this(last-status.state 'sealed-acked')
      `this(last-status.state 'sealed-nacked')
    ==
  ::
      %watch-ack
    ?~  p.sign
      `this(last-status.state 'watch-acked')
    `this(last-status.state 'watch-nacked')
  ::
      %kick
    `this(last-status.state 'kicked')
  ::
      %fact
    ?.  =(%noun p.cage.sign)
      (on-agent:def wire sign)
    ?~  leader.state
      `this
    ?.  =(src.bowl u.leader.state)
      `this
    =/  incoming  ;;(^ledger q.q.cage.sign)
    ?.  (gth seq.incoming seq.ledger.state)
      `this
    =.  ledger.state  incoming
    =.  last-status.state  'synced'
    :_  this
    [%give %fact ~[/state] %noun !>(ledger.state)]~
  ==
::
++  on-arvo   on-arvo:def
++  on-fail   on-fail:def
--
